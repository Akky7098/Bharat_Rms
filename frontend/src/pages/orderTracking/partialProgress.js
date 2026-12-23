export const quantityText = n => Number(n).toLocaleString('en-IN', {maximumFractionDigits:3});
export function materialProgress(tracking, stage) {
  return (tracking.partialMaterial?.items || []).map(item => {
    const completed = stage.status === 'skipped' || (!(stage.partialEntries || []).length && (stage.status === 'completed' || stage.actualDate))
      ? item.quantity : (stage.partialEntries || []).filter(e => !e.reversed).reduce((sum,e) => sum + (e.items || []).filter(x => x.itemId === item.id).reduce((n,x) => n + x.quantity,0),0);
    return {...item, completed, remaining:Math.max(0,item.quantity-completed)};
  });
}
export const hasPartialProgress = stage => (stage.partialEntries || []).some(e => !e.reversed) && stage.status !== 'completed';
export function weightSummary(rows, selections = {}) {
  const known = rows.length > 0 && rows.every(row => row.weightKG != null && row.quantity > 0);
  if (!known) return null;
  const total = rows.reduce((n,row) => n + row.weightKG,0);
  const completed = rows.reduce((n,row) => n + row.weightKG * (row.completed || 0) / row.quantity,0);
  const selected = rows.reduce((n,row) => n + row.weightKG * (Number(selections[row.id]) || 0) / row.quantity,0);
  return {total, completed, selected, remaining:Math.max(0,total-completed-selected)};
}
