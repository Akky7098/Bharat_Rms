import React from 'react';
import {materialProgress, weightSummary, quantityText} from '../partialProgress';

const timestamp = value => new Date(value || 0).getTime() || 0;
export default function StageQuantityCard({tracking}) {
  if (!tracking.partialMaterial?.items?.length) return null;
  const stages = (tracking.milestones || []).filter(stage => stage.code !== 'planning' && stage.status !== 'skipped');
  // Activity history also captures reversals, so the balance follows the latest update.
  const updates = [...(tracking.activityHistory || [])].filter(event => event.type === 'milestone_updated' && stages.some(stage => stage.code === event.status)).sort((a,b)=>timestamp(b.createdAt)-timestamp(a.createdAt));
  const latest = updates[0];
  const stageTime = stage => Math.max(timestamp(stage.actualDate), ...(stage.partialEntries || []).map(entry=>timestamp(entry.createdAt)));
  const stage = (latest && stages.find(item=>item.code === latest.status)) || [...stages].filter(item=>stageTime(item)>0).sort((a,b)=>stageTime(b)-stageTime(a))[0] || stages.find(item=>item.isCurrent) || stages[0];
  if (!stage) return null;
  const weight = weightSummary(materialProgress(tracking,stage));
  return <section className="ot-stage-quantities" aria-label="Stage quantity balances">
    <small>LAST UPDATED STAGE</small>
    <h3>{stage.label}</h3>
    <div className="ot-stage-quantities__stage">
      <div><span className="ot-stage-quantities__ready">Ready<strong>{weight ? `${quantityText(weight.completed)} KG` : 'Weight unavailable'}</strong></span>
      <span className="ot-stage-quantities__balance">Left<strong>{weight ? `${quantityText(weight.remaining)} KG` : 'Weight unavailable'}</strong></span></div>
    </div>
    <small>Calculated weights are estimates.</small>
  </section>;
}
