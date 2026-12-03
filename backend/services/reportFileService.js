const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');
const MAX_ROWS = 20000;
const clean = (value, max = 4000) => String(value ?? '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '').slice(0, max);
function validateReport(input) {
  if (!input || !['excel', 'pdf'].includes(input.format)) throw new Error('Choose Excel or PDF.');
  if (!Array.isArray(input.columns) || !input.columns.length || input.columns.length > 18) throw new Error('Invalid report columns.');
  if (!Array.isArray(input.rows) || input.rows.length > MAX_ROWS) throw new Error('Please narrow the filters to 20,000 records or fewer.');
  const columns = input.columns.map(c => clean(c, 100));
  const rows = input.rows.map(row => {
    if (!Array.isArray(row) || row.length !== columns.length) throw new Error('Report row does not match its columns.');
    return row.map(v => typeof v === 'number' && Number.isFinite(v) ? v : clean(v));
  });
  return { format: input.format, title: clean(input.title || 'Report', 150), filters: clean(input.filters || 'All accessible records', 2000), columns, rows,
    summary: (Array.isArray(input.summary) ? input.summary : []).slice(0, 20).map(x => [clean(x[0], 100), clean(x[1], 150)]),
    generated: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) + ' IST' };
}
const xml = value => clean(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
function crc32(buffer) { let crc = -1; for (const byte of buffer) { crc ^= byte; for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1)); } return (crc ^ -1) >>> 0; }
// Small standards-compliant ZIP writer; no spreadsheet dependency or executable required.
function zip(files) {
  const parts = [], directory = []; let offset = 0;
  for (const [name, value] of Object.entries(files)) {
    const filename = Buffer.from(name), data = Buffer.from(value), crc = crc32(data);
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50); local.writeUInt16LE(20, 4); local.writeUInt32LE(crc, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(filename.length, 26);
    parts.push(local, filename, data);
    const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt32LE(crc, 16); central.writeUInt32LE(data.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(filename.length, 28); central.writeUInt32LE(offset, 42);
    directory.push(central, filename); offset += local.length + filename.length + data.length;
  }
  const central = Buffer.concat(directory), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(central.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, central, end]);
}
function excel(report) {
  const letters = i => String.fromCharCode(65 + i);
  const preamble = [[report.title], ['Filters', report.filters], ['Generated', report.generated], ['Matching records', report.rows.length], ...report.summary, []];
  const headerRow = preamble.length + 1, all = [...preamble, report.columns, ...report.rows];
  const cell = (v, col, row, style) => typeof v === 'number' ? `<c r="${letters(col)}${row}" s="${style}"><v>${v}</v></c>` : `<c r="${letters(col)}${row}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${xml(v)}</t></is></c>`;
  const sheet = `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="${headerRow}" xSplit="1" topLeftCell="B${headerRow + 1}" activePane="bottomRight" state="frozen"/></sheetView></sheetViews><cols>${report.columns.map((_,i)=>`<col min="${i+1}" max="${i+1}" width="${i===0?28:24}" customWidth="1"/>`).join('')}</cols><sheetData>${all.map((row,i)=>`<row r="${i+1}" ht="${i===0?28:i+1===headerRow?32:42}" customHeight="1">${row.map((v,j)=>cell(v,j,i+1,i===0?3:i+1===headerRow?1:i>=headerRow&&i%2?2:0)).join('')}</row>`).join('')}</sheetData><autoFilter ref="A${headerRow}:${letters(report.columns.length-1)}${Math.max(headerRow,all.length)}"/></worksheet>`;
  return zip({
    '[Content_Types].xml':'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>',
    '_rels/.rels':'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    'xl/workbook.xml':'<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Report" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels':'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
    'xl/styles.xml':'<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="3"><font><sz val="11"/><name val="Arial"/><color rgb="FF253441"/></font><font><b/><sz val="11"/><name val="Arial"/><color rgb="FFFFFFFF"/></font><font><b/><sz val="16"/><name val="Arial"/><color rgb="FF174D62"/></font></fonts><fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF174D62"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF0F5F8"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf fontId="1" fillId="2" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf fontId="0" fillId="3" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf fontId="2" fillId="0" borderId="0" xfId="0"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>',
    'xl/worksheets/sheet1.xml':sheet,
  });
}
async function pdf(report) {
  const doc = await PDFDocument.create(), regular = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const safe = v => clean(v).replace(/₹/g, 'Rs. ').replace(/[–—]/g, '-').replace(/[^\x20-\x7e\n]/g, ' ');
  const width = 842, height = 595, margin = 30, colWidth = (width-margin*2)/report.columns.length;
  const ink=rgb(.14,.20,.26),brand=rgb(.09,.30,.38),pale=rgb(.94,.96,.98);
  let page,y;
  const wrap = (value,font,size,w) => {const lines=[];for(const paragraph of safe(value).split('\n')){let line='';for(const word of paragraph.split(/\s+/)){if(font.widthOfTextAtSize((line?' ':'')+word,size)+font.widthOfTextAtSize(line,size)>w && line){lines.push(line);line='';}let token=word;while(font.widthOfTextAtSize(token,size)>w){let take=1;while(take<token.length&&font.widthOfTextAtSize(token.slice(0,take+1),size)<=w)take++;if(line){lines.push(line);line='';}lines.push(token.slice(0,take));token=token.slice(take);}line+=(line?' ':'')+token;}lines.push(line);}return lines;};
  const text=(v,x,yy,size=9,font=regular,color=ink)=>page.drawText(safe(v),{x,y:yy,size,font,color});
  const heading=()=>{const lines=report.columns.map(c=>wrap(c,bold,8,colWidth-10)),h=Math.max(...lines.map(x=>x.length))*10+12;page.drawRectangle({x:margin,y:y-h,width:width-2*margin,height:h,color:brand});lines.forEach((ls,i)=>ls.forEach((l,n)=>text(l,margin+i*colWidth+5,y-12-n*10,8,bold,rgb(1,1,1))));y-=h;};
  const addPage=()=>{page=doc.addPage([width,height]);y=height-margin;text(report.title,margin,y-15,15,bold,brand);y-=31;};
  addPage();for(const line of wrap('Filters: '+report.filters,regular,9,width-margin*2)){text(line,margin,y,9);y-=12;}text('Generated: '+report.generated,margin,y,8);y-=22;
  const cards=[['Matching records',String(report.rows.length)],...report.summary];
  for(let i=0;i<cards.length;i+=4){if(y<100)addPage();cards.slice(i,i+4).forEach((c,j)=>{const cw=(width-margin*2)/4;page.drawRectangle({x:margin+j*cw,y:y-44,width:cw-8,height:40,color:pale});text(c[0],margin+j*cw+8,y-14,8);text(c[1],margin+j*cw+8,y-31,11,bold,brand);});y-=50;}
  heading();
  for(let index=0;index<report.rows.length;index++){
    const lines=report.rows[index].map(v=>wrap(v,regular,8,colWidth-10));let line=0,total=Math.max(...lines.map(x=>x.length));
    while(line<total){if(y<margin+24){addPage();heading();}const count=Math.min(total-line,Math.max(1,Math.floor((y-margin-16)/11)));const h=count*11+10;if(index%2===0)page.drawRectangle({x:margin,y:y-h,width:width-margin*2,height:h,color:pale});lines.forEach((ls,i)=>ls.slice(line,line+count).forEach((l,n)=>text(l,margin+i*colWidth+5,y-13-n*11,8)));y-=h;line+=count;}
  }
  if(!report.rows.length){text('No matching records.',margin,y-20,10);}
  const pages=doc.getPages();pages.forEach((p,i)=>p.drawText(`${i+1} / ${pages.length}`,{x:width-65,y:14,size:8,font:regular,color:ink}));return Buffer.from(await doc.save());
}
async function buildReportFile(input) {const report=validateReport(input);return {buffer:report.format==='excel'?excel(report):await pdf(report),extension:report.format==='excel'?'xlsx':'pdf',mime:report.format==='excel'?'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':'application/pdf'};}
module.exports={buildReportFile,validateReport};
