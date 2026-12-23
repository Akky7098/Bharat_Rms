import React from 'react';
import { materialProgress, quantityText, weightSummary } from '../partialProgress';
import { formatDateTime } from '../orderTrackingUtils';
export default function PartialProgressDetails({tracking, stage, compact = false}) {
  const rows = materialProgress(tracking,stage);
  if (!rows.length) return null;
  const weight = weightSummary(rows);
  return <div className="ot-partial-details">
    <strong>Material progress · {stage.label}</strong>
    {weight ? <p>Completed: {quantityText(weight.completed)} KG · Remaining: {quantityText(weight.remaining)} KG <small>(includes estimated weights where calculated)</small></p> : <p>Some weights need dimensions; quantities remain tracked below.</p>}
    <details open={!compact}><summary>View material quantities and update history</summary>
    {rows.map(row => <div key={row.id} className="ot-partial-detail-row"><span>{row.description}</span><b>{quantityText(row.completed)} / {quantityText(row.quantity)} {row.unit}</b><small>Remaining: {quantityText(row.remaining)} {row.unit}</small></div>)}
    {(stage.partialEntries || []).filter(e => !e.reversed).map((event,index) => <p key={event._id || index} className="ot-partial-audit">{formatDateTime(event.createdAt)} · {event.performedBy?.name || 'User'} · {(event.items || []).map(line => `${line.quantity} ${rows.find(r => r.id === line.itemId)?.unit || ''} (${line.itemId})`).join(', ')}{event.comment ? ` · ${event.comment}` : ''}</p>)}
    </details>
  </div>;
}
