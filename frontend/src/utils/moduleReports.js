const val=(r,path)=>path.split('.').reduce((v,k)=>v?.[k],r);
const first=(r,paths)=>paths.split('|').map(p=>val(r,p)).find(v=>v!==undefined&&v!==null&&v!=='');
const text=v=>Array.isArray(v)?v.map(text).join('\n'):v&&typeof v==='object'?(v.name||v.companyName||v.title||''):v??'';
const date=v=>v?new Date(v).toLocaleString('en-IN',{timeZone:'Asia/Kolkata',day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'}):'';
const fields={
 salesOrder:[['Customer','companyName'],['PO','poNumber'],['Order date','orderDate'],['Sales person','salesPersonName'],['Value (Rs.)','orderValue'],['Status','approvalStatus'],['Mill','millName'],['Material / size / qty / rate','sizeGradeQuantityRate'],['Delivery','deliveryTime']],
 enquiry:[['Enquiry','enquiryNumber'],['Date','enquiryDate'],['Company','companyName'],['Sales person','salesPersonId.name|salesPersonName'],['Contact','customerName'],['Phone','contactNumber'],['Grade','grade'],['Quantity','quantity'],['Status','status|currentStatus']],
 dispatch:[['Customer','companyName'],['Sales person','salesPersonName|salesPersonId.name'],['Invoice','invoiceNumber'],['Invoice date','invoiceDate'],['Dispatch date','dispatchDate'],['Invoice value (Rs.)','invoiceValue'],['Paid (Rs.)','paidAmount'],['Outstanding (Rs.)','pendingAmount'],['Due date','revisedPaymentDueDate|paymentDueDate'],['Payment','paymentStatus'],['Delivery','dispatchStatus'],['Quantity','quantity'],['PO / LR','poNumber']],
 tracking:[['Tracking no.','trackingNumber|trackingId'],['Company','companyName|salesOrderId.companyName'],['PO','poNumber|salesOrderId.poNumber'],['Sales person','salesPersonName|salesOrderId.salesPersonName'],['Current stage','currentStatus|status|currentStage'],['Progress (%)','progressPercentage|progress'],['Ship date','estimatedShipDate'],['Delivery date','estimatedDeliveryDate'],['Material','materialDescription|sizeGradeQuantityRate']],
 coldCall:[['Company','companyName'],['Date','activityDate|date|createdAt'],['Sales person','salesPersonId.name|salesPersonName'],['Activity','activityType'],['Contact','contactPerson|contactPersonName'],['Phone','contactNumber|mobileNumber'],['Notes','remarks|remark|description']],
 receivables:[['Customer','companyName'],['Sales person','salesPersonName|salesPersonId.name'],['Outstanding (Rs.)','totalOutstanding|outstandingAmount'],['Overdue (Rs.)','totalOverdue|overdueAmount'],['Risk','riskStatus'],['Payment','paymentStatus'],['Invoices','invoiceCount']],
 timesheet:[['Employee','employeeName|employeeId.name|salesPersonId.name'],['Date','reportDate|date'],['Work summary','workSummary|todayWork|summary'],['Challenges','challenges'],['Tomorrow plan','tomorrowPlan|nextDayPlan'],['Status','status']],
 attendance:[['Employee','employeeName|employeeId.name'],['Date','attendanceDate'],['Check-in (IST)','checkIn.time'],['Check-out (IST)','checkOut.time'],['Mode','workMode'],['Status','attendanceStatus'],['Minutes','totalWorkingMinutes'],['Check-in location','checkIn.locationAddress'],['Check-out location','checkOut.locationAddress']],
 mtc:[['Customer','companyName'],['Provider','mtcProvider'],['TC no.','tcNumber|certificateNumber'],['Date','date|createdAt'],['Grade','grade'],['Size','size'],['Weight','weight'],['Pieces','pieces|pcs'],['Heat / Lot','heatNumber|lotNumber']],
 support:[['Ticket','ticketNumber'],['Title','title'],['Raised by','createdByName|createdBy.name'],['Assigned to','assignedToName|assignedTo.name'],['Priority','priority'],['Status','status'],['Due date','dueDate'],['Description','description']],
 itSupport:[['Ticket','ticketNumber'],['Title','title'],['Raised by','raisedByName|raisedBy.name|createdBy.name'],['Assigned to','assignedToName|assignedTo.name'],['Module','module'],['Priority','priority'],['Status','status'],['Created','createdAt'],['Description','description']],
 documents:[['Title','title|name'],['Description','description'],['Access','accessLevel'],['File','originalName|fileName'],['Uploaded','createdAt']],
 pdfGenerator:[['Document no.','documentNumber'],['Type','documentType|type'],['Customer','customerName|companyName'],['Reference','referenceNumber'],['Revision','revisionNumber'],['Created by','createdByName|createdBy.name'],['Created','createdAt']],
};
export const describeReportFilters=(filters={},people=[])=>Object.entries(filters).filter(([k,v])=>!['page','limit'].includes(k)&&v!==''&&v!==null&&v!==undefined).map(([k,v])=>`${k.replace(/([A-Z])/g,' $1')}: ${people.find(p=>String(p._id||p.id)===String(v))?.name||v}`).join(' · ')||'All accessible records';
export function makeModuleReport(kind,records,{title,filters={},people=[],summary=[]}={}){
 const spec=fields[kind]||fields.salesOrder;
 const rows=records.map(r=>spec.map(([label,path])=>{const v=first(r,path);return /date|IST|Created|Uploaded/i.test(label)?date(v):text(v);}));
 const totals=[];
 for(const [label,path] of spec){if(/\(Rs\.\)/.test(label)){const total=records.reduce((n,r)=>n+(Number(first(r,path))||0),0);totals.push([label,total.toLocaleString('en-IN',{maximumFractionDigits:2})]);}}
 return {title:title||kind,filters:typeof filters==='string'?filters:describeReportFilters(filters,people),columns:spec.map(x=>x[0]),rows,summary:[...totals,...summary].slice(0,20)};
}
export function trackingDetailReport(record){
 const milestones=record.milestones||record.stages||[];
 const main=makeModuleReport('tracking',[record],{title:'Order tracking detail'});
 return {title:main.title,filters:main.rows[0].map((v,i)=>v?`${main.columns[i]}: ${v}`:'').filter(Boolean).join(' · '),summary:[],columns:['Stage','Status','Plan date','Actual date','Remarks'],rows:milestones.map(m=>[m.title||m.name||m.stageName||m.stage,m.status||'',date(m.plannedDate||m.planDate),date(m.completedAt||m.actualDate),m.remarks||m.remark||''])};
}
