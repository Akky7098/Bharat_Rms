export const quantityText = n => Number(n).toLocaleString('en-IN', {maximumFractionDigits:3});
export const isMaterialItem = item => !/^\s*(?:\d+[\s.)-]*)*$/.test(String(item.description ?? 'material'));
export function quantityError(row, value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 'Enter a positive quantity.';
  if (row.unit === 'PCS' && !Number.isInteger(n)) return 'Enter a whole number of pieces.';
  if (n > Math.min(row.available ?? row.remaining, row.remaining ?? row.available)) return `Quantity exceeds the eligible balance (${quantityText(row.available ?? row.remaining)} ${row.unit}).`;
  return '';
}
export function materialProgress(tracking, stage) {
  return (tracking.partialMaterial?.items || []).filter(isMaterialItem).map(item => {
    const completed = stage.status === 'skipped' || (!(stage.partialEntries || []).length && (stage.status === 'completed' || stage.actualDate))
      ? item.quantity : (stage.partialEntries || []).filter(e => !e.reversed).reduce((sum,e) => sum + (e.items || []).filter(x => x.itemId === item.id).reduce((n,x) => n + x.quantity,0),0);
    return {...item, completed, remaining:Math.max(0,item.quantity-completed)};
  });
}
export const hasPartialProgress = stage => (stage.partialEntries || []).some(e => !e.reversed) && stage.status !== 'completed';
export function weightSummary(rows, selections = {}) {
  rows = rows.filter(isMaterialItem);
  if (rows.some(row => selections[row.id] !== undefined && quantityError(row, selections[row.id]))) return null;
  const known = rows.length > 0 && rows.every(row => row.weightKG != null && row.quantity > 0);
  if (!known) return null;
  const total = rows.reduce((n,row) => n + row.weightKG,0);
  const completed = rows.reduce((n,row) => n + row.weightKG * (row.completed || 0) / row.quantity,0);
  const selected = rows.reduce((n,row) => n + row.weightKG * (Number(selections[row.id]) || 0) / row.quantity,0);
  return {total, completed, selected, remaining:Math.max(0,total-completed-selected)};
}

// The header describes the displayed current stage, independently of sidebar history.
export function headerWeightSummary(tracking, stage) {
  const items = tracking.partialMaterial?.items?.length ? tracking.partialMaterial.items : tracking.parsedMaterialItems || [];
  if (items.length) {
    const summary = weightSummary(materialProgress({...tracking,partialMaterial:{items}},stage || {}));
    if (summary) return summary;
    // Never estimate a partial split when individual item weights are unknown.
    if ((stage?.partialEntries || []).some(entry=>!entry.reversed)) return null;
  }
  const knownTotal = Number(tracking.orderWeightKG);
  if (knownTotal > 0) {
    const completed = stage?.status === 'completed' || Boolean(stage?.actualDate) ? knownTotal : 0;
    return {total:knownTotal,completed,selected:0,remaining:knownTotal-completed};
  }
  const quantity = Number(tracking.material?.quantity);
  const unit = String(tracking.material?.quantityUnit || '').toUpperCase();
  if (!(quantity > 0) || !['KG','KGS','MT','TON','TONNE','TONNES'].includes(unit)) return null;
  const total = quantity * (['KG','KGS'].includes(unit) ? 1 : 1000);
  const completed = stage?.status === 'completed' || Boolean(stage?.actualDate) ? total : 0;
  return {total,completed,selected:0,remaining:total-completed};
}
