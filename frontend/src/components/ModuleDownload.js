import React,{useEffect,useRef,useState,useSyncExternalStore} from 'react';
import {createPortal} from 'react-dom';
import {Download,FileSpreadsheet,FileText,Loader2} from 'lucide-react';
import {saveReport} from '../services/reportExportService';
import './ModuleDownload.css';
let current=null;const listeners=new Set();const emit=()=>listeners.forEach(fn=>fn());
export function useModuleReport(build){const latest=useRef(build);latest.current=build;useEffect(()=>{const entry={build:()=>latest.current()};current=entry;emit();return()=>{if(current===entry){current=null;emit();}};},[]);}
const subscribe=fn=>{listeners.add(fn);return()=>listeners.delete(fn);};
const visible=node=>node&&node.getBoundingClientRect().width>0&&node.getBoundingClientRect().height>0;
export default function ModuleDownload(){
 const entry=useSyncExternalStore(subscribe,()=>current,()=>null),[host,setHost]=useState(null),[open,setOpen]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[position,setPosition]=useState({});const button=useRef(null),menu=useRef(null);
 useEffect(()=>{setOpen(false);setError('');if(!entry)return;let anchor;
 const attach=()=>{const main=document.querySelector('.dashboard .main');if(!main)return;
 const search=[...main.querySelectorAll('.mobile-page-search')].find(visible);
 const header=[...main.querySelectorAll('.ios-sales-header-row,[class*="header-row"],.ot-detail-nav,.ot-page-head,.moa-unified-header,.pdfgen-header,.it-support-header,.enquiry-header,.sales-order-header,.dispatch-header,.timesheet-header,.receivable-header,.cold-header,.doc-header,.mtc-header,.support-hero,.dashboard-topbar')].find(visible);
 const target=search?.parentElement||header;if(!target||anchor?.parentElement===target)return;
 anchor?.remove();anchor=document.createElement('span');anchor.className='module-export-host';if(search)search.insertAdjacentElement('afterend',anchor);else target.appendChild(anchor);setHost(anchor);};
 attach();const observer=new MutationObserver(attach);observer.observe(document.body,{childList:true,subtree:true});window.addEventListener('resize',attach);return()=>{observer.disconnect();window.removeEventListener('resize',attach);anchor?.remove();setHost(null);};},[entry]);
 useEffect(()=>{if(!open)return;const close=e=>{if(!button.current?.contains(e.target)&&!menu.current?.contains(e.target))setOpen(false);};const key=e=>{if(e.key==='Escape'){setOpen(false);button.current?.focus();}};document.addEventListener('pointerdown',close);document.addEventListener('keydown',key);return()=>{document.removeEventListener('pointerdown',close);document.removeEventListener('keydown',key);};},[open]);
 const run=async format=>{setOpen(false);setBusy(true);setError('');const captured=entry;try{const report=await captured.build();await saveReport(report,format);}catch(e){setError(e.message||'Download failed. Please try again.');}finally{setBusy(false);}};
 if(!entry||!host)return null;
 return <>{createPortal(<button ref={button} className="module-download-button" type="button" disabled={busy} aria-label={busy?'Preparing download':'Download report'} aria-expanded={open} onClick={()=>{const rect=button.current.getBoundingClientRect();setPosition({top:Math.min(rect.bottom+8,window.innerHeight-150),left:Math.max(8,Math.min(rect.right-190,window.innerWidth-198))});setOpen(!open);}}>{busy?<Loader2 size={18} className="module-download-spin"/>:<Download size={18}/>}<span>{busy?'Preparing…':'Download'}</span></button>,host)}
 {open&&createPortal(<div ref={menu} className="module-download-menu" style={position} role="group" aria-label="Download format"><button type="button" onClick={()=>run('excel')}><FileSpreadsheet size={18}/>Download Excel</button><button type="button" onClick={()=>run('pdf')}><FileText size={18}/>Download PDF</button><small>All records matching this view</small></div>,document.body)}
 {error&&createPortal(<div className="module-download-error" role="alert">{error}<button onClick={()=>setError('')} aria-label="Dismiss download error">×</button></div>,document.body)}</>;
}
