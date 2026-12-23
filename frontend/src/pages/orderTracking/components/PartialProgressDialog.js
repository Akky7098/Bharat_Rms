import React, {useEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {getTrackingQuantities, updateTrackingQuantities} from '../../../services/orderTrackingService';
import {quantityText, weightSummary} from '../partialProgress';
export default function PartialProgressDialog({trackingId, stage, completeRemaining=false, onClose, onSaved}) {
  const dialog = useRef(null);
  const requestId = useRef(`partial-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  const [data,setData] = useState(null);
  const [rows,setRows] = useState([]);
  const [selected,setSelected] = useState({});
  const [confirmed,setConfirmed] = useState(false);
  const [comment,setComment] = useState('');
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  useEffect(() => { dialog.current?.showModal(); let live=true;
    getTrackingQuantities(trackingId,stage._id).then(result => { if(!live)return; setData(result);setRows(result.items);
      if(completeRemaining) setSelected(Object.fromEntries(result.items.filter(r=>r.available>0).map(r=>[r.id,r.available])));
    }).catch(err=> {if(live)setError(err.message);});
    return ()=>{live=false;};
  },[trackingId,stage._id,completeRemaining]);
  const weight = weightSummary(rows,selected);
  const valid = rows.length && rows.every(row=>row.quantity>0 && (row.unit!=='PCS'||Number.isInteger(Number(row.quantity)))) &&
    Object.entries(selected).some(([,n])=>Number(n)>0) && Object.entries(selected).every(([id,n])=> {
      const row=rows.find(r=>r.id===id); return row && Number(n)>0 && Number(n)<=row.available && (row.unit!=='PCS'||Number.isInteger(Number(n)));
    }) && (data?.initialized || confirmed);
  const save = async () => {
    if(busy||!valid)return;setBusy(true);setError('');
    try { await updateTrackingQuantities(trackingId,stage._id,{requestId:requestId.current,version:data.version,
      confirmItems:rows.map(r=>({id:r.id,quantity:Number(r.quantity),unit:r.unit})),
      items:Object.entries(selected).filter(([,n])=>Number(n)>0).map(([itemId,n])=>({itemId,quantity:Number(n)})),comment});
      await onSaved();
    } catch(err){setError(err.message);} finally{setBusy(false);}
  };
  return createPortal(<dialog ref={dialog} className="ot-partial-dialog" aria-labelledby="ot-partial-title" onCancel={e=>{e.preventDefault();if(!busy)onClose();}}>
    <header><div><small>QUANTITY UPDATE</small><h2 id="ot-partial-title">{completeRemaining?'Complete eligible balance':'Partial completion'} · {stage.label}</h2></div><button type="button" aria-label="Close quantity update" disabled={busy} onClick={onClose}>×</button></header>
    <div className="ot-partial-dialog__body">
      {!data&&!error&&<p role="status">Loading material quantities…</p>}
      {data&&<><p>Select material and enter the quantity completed in this stage. Only quantities finished in the previous stage are eligible. This records completion, not the start of work.</p>
      {!data.initialized&&<div className="ot-partial-notice">First partial update: verify every material line and ordered quantity below. These quantities will be saved for this order. Missing quantities must be entered before continuing.</div>}
      {!data.initialized&&<details><summary>Compare with original order material</summary><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{data.sourceText}</pre></details>}
      {rows.map((row,index)=><section key={row.id} className="ot-partial-item">
        <label className="ot-partial-item__title"><input type="checkbox" checked={selected[row.id]!==undefined} disabled={busy||!(row.available>0)} onChange={e=>setSelected(previous=>{const next={...previous};if(e.target.checked)next[row.id]=Math.min(1,row.available);else delete next[row.id];return next;})}/><strong>{index+1}. {row.description}</strong></label>
        {row.needsConfirmation&&!data.initialized&&<label>Confirm ordered quantity <input aria-label={`Ordered quantity ${index+1}`} type="number" min="0.000001" value={row.quantity||''} onChange={e=>{const quantity=Number(e.target.value);setRows(previous=>previous.map(r=>r.id===row.id?{...r,quantity,remaining:quantity,available:stage.isCurrent?quantity:0,weightKG:r.unit==='KG'?quantity:r.weightKG}:r));setSelected({});}}/><select aria-label={`Quantity unit ${index+1}`} value={row.unit} onChange={e=>{setRows(previous=>previous.map(r=>r.id===row.id?{...r,unit:e.target.value,weightKG:e.target.value==='KG'?r.quantity:null}:r));setSelected({});}}><option value="PCS">Pieces</option><option value="KG">KG</option><option value="M">Metres</option></select></label>}
        <div className="ot-partial-item__numbers"><span>Ordered <b>{row.quantity?quantityText(row.quantity):'Confirm'} {row.unit}</b></span><span>Completed <b>{quantityText(row.completed)} {row.unit}</b></span><span>Eligible now <b>{quantityText(row.available)} {row.unit}</b></span></div>
        {selected[row.id]!==undefined&&<div className="ot-partial-item__edit"><label>Complete now<input aria-label={`Complete quantity ${index+1}`} type="number" min={row.unit==='PCS'?1:0.000001} max={row.available} step={row.unit==='PCS'?1:'any'} value={selected[row.id]} disabled={busy} onChange={e=>setSelected(previous=>({...previous,[row.id]:e.target.value}))}/></label><label><input type="checkbox" checked={Number(selected[row.id])===row.available} disabled={busy} onChange={e=>setSelected(previous=>({...previous,[row.id]:e.target.checked?row.available:Math.min(1,row.available)}))}/> All eligible {row.unit==='PCS'?'pieces':'quantity'}</label><p>Remaining after saving: <b>{quantityText(Math.max(0,(row.remaining||0)-(Number(selected[row.id])||0)))} {row.unit}</b>{row.weightKG!=null&&row.quantity>0?` · Selected weight: ${quantityText(row.weightKG*Number(selected[row.id]||0)/row.quantity)} KG`:''}</p></div>}
      </section>)}
      {weight?<div className="ot-partial-totals"><span>Total <b>{quantityText(weight.total)} KG</b></span><span>Previously completed <b>{quantityText(weight.completed)} KG</b></span><span>Selected now <b>{quantityText(weight.selected)} KG</b></span><span>Remaining after saving <b>{quantityText(weight.remaining)} KG</b></span><small>Dimensional weights are estimates using steel density. Recorded KG quantities retain their stated weight.</small></div>:<p>Full weight total unavailable: some material dimensions or weights need details. Quantities will still be tracked.</p>}
      {!data.initialized&&<label className="ot-partial-confirm"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> I have checked all material lines and ordered quantities.</label>}
      <label>Remark (optional)<textarea maxLength={2000} value={comment} onChange={e=>setComment(e.target.value)} disabled={busy}/></label>
      <p>All required quantities completed = stage completed automatically. Remaining material stays pending. Partial updates do not shift plan dates.</p></>}
      {error&&<p role="alert" className="ot-inline-error">{error}</p>}
    </div><footer><button type="button" disabled={busy} onClick={onClose}>Cancel</button><button type="button" disabled={busy||!valid} onClick={save}>{busy?'Saving…':'Confirm completed quantity'}</button></footer>
  </dialog>,document.body);
}
