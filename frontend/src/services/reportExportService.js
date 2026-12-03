import axios from 'axios';
const BASE=process.env.REACT_APP_BACKEND_URL || 'https://bharatspecialsteels.bharatspecialsteels.com';
const headers=()=>({Authorization:`Bearer ${localStorage.getItem('token')}`});
export function unpackReportPage(response) {
  const body=response?.data && !Array.isArray(response.data) ? response.data : response;
  const rows=[body?.salesOrders,body?.tickets,body?.items,body?.documents,body?.data,response?.data,response].find(Array.isArray);
  if(!rows) throw new Error('The report data could not be read. Please refresh and try again.');
  return {rows,pagination:body?.pagination || response?.pagination || null};
}
export async function fetchAllReportRows(fetchPage, filters={}) {
  const query=Object.fromEntries(Object.entries(filters).filter(([,v])=>v!==''&&v!==null&&v!==undefined));
  const all=[],ids=new Set();let page=1,expected=null;
  while(true){
    const {rows,pagination:p}=unpackReportPage(await fetchPage({...query,page,limit:200}));
    if(p){const total=Number(p.totalRecords??p.total??p.totalItems);if(Number.isFinite(total)){if(expected!==null&&expected!==total)throw new Error('Records changed during export. Please try again.');expected=total;}}
    if(expected>20000)throw new Error('Please narrow the filters to 20,000 records or fewer.');
    for(const row of rows){if(row._id){const id=String(row._id);if(ids.has(id))throw new Error('The data changed or a page repeated during export. Please try again.');ids.add(id);}all.push(row);}
    if(all.length>20000)throw new Error('Please narrow the filters to 20,000 records or fewer.');
    const pages=Number(p?.totalPages??p?.pages);
    if(!p || (Number.isFinite(pages)&&page>=pages) || (expected!==null&&all.length>=expected))break;
    if(!rows.length)throw new Error('Some report pages were unavailable. Please try again.');
    page++;if(page>1000)throw new Error('Too many pages. Please narrow the filters.');
  }
  if(expected!==null&&all.length!==expected)throw new Error('The report count changed. Please refresh and retry.');
  return all;
}
export async function saveReport(report,format){
  const response=await axios.post(`${BASE}/api/report-export`,{...report,format},{headers:headers(),responseType:'blob'});
  const blob=response.data;
  const name=`${String(report.title||'Bharat-report').replace(/[^a-z0-9 -]/gi,'').trim().replace(/\s+/g,'-')}.${format==='excel'?'xlsx':'pdf'}`;
  const file=new File([blob],name,{type:blob.type});
  if(window.matchMedia('(display-mode: standalone)').matches && navigator.canShare?.({files:[file]})){
    try{await navigator.share({files:[file],title:report.title});return;}catch(error){if(error.name==='AbortError')return;}
  }
  const url=URL.createObjectURL(blob),anchor=document.createElement('a');anchor.href=url;anchor.download=name;document.body.appendChild(anchor);anchor.click();anchor.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
}
