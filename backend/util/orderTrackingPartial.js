// Quantity ledger shared by preview, completion and reversal. No network or DB writes.
const { extractSalesOrderItems } = require('../services/managementOrderAnalyticsService');
const round = n => Math.round(n * 1e6) / 1e6;
const EPS = 1e-6;
const materialItem = item => !/^\s*(?:\d+[\s.)-]*)*$/.test(String(item.description ?? item.original ?? ''));
const complete = stage => ['completed', 'skipped'].includes(stage.status) || Boolean(stage.actualDate);
function parseItems(description) {
  // Historical orders sometimes put several unnumbered material lines on one line.
  const text = String(description || '').replace(/\s+(?=(?:D\d|M\d|DB\s*-?\s*6|HCHCR|EN\s*\d+[A-Z]*|H\s*-?\s*13|P20|MS|C45|SAE\s*\d+|DIN\s*1\.\d{4})(?:\s*\/\s*[\d.]+)?\s*(?:[-–—Øø⌀Φφ∅]|DIA|\d))/gi, '\n');
  return extractSalesOrderItems({ sizeGradeQuantityRate: text }).filter(materialItem).filter(row => !/^(?:MAKE|NOTES?|REMARKS?|PACKING|FREIGHT|GST|TOTAL|SUPPLY\s+SIZE|FINISH(?:ED)?\s+SIZE)\b/i.test(String(row.original).trim())).map((row, index) => {
    const original = String(row.original).trim();
    const qtyText = original.split(/@|\bat\s+(?:Rs\.?\s*)?\d/i)[0].replace(/,/g, '');
    const pieces = qtyText.match(/(\d+(?:\.\d+)?)\s*(?:PCS?|PIECES?|NOS?\.?)\b/i);
    const mass = /^EXPLICIT_(?:KG|MT)$/.test(row.quantitySource || '');
    const metres = qtyText.match(/(?:QTY|QUANTITY|TOTAL\s+LENGTH|LENGTH)\s*[:=-]?\s*(\d+(?:\.\d+)?)\s*(?:MTRS?|MET(?:ER|RE)S?|M)\b/i);
    const quantity = pieces ? Number(pieces[1]) : mass ? row.quantityKG : metres ? Number(metres[1]) : null;
    return { id: `item-${index + 1}`, description: original, grade: row.grade, quantity,
      unit: pieces ? 'PCS' : metres && !mass ? 'M' : 'KG', weightKG: row.quantityKG ?? null,
      weightSource: row.quantitySource || 'UNRESOLVED', needsConfirmation: !(quantity > 0) };
  });
}
function done(stage, item) {
  if (stage.status === 'skipped') return item.quantity;
  const events = stage.partialEntries || [];
  if (!events.length && complete(stage)) return item.quantity; // Existing full completions.
  return round(events.filter(e => !e.reversed).reduce((sum, event) => sum + (event.items || []).filter(x => x.itemId === item.id).reduce((n, x) => n + x.quantity, 0), 0));
}
function stageRows(tracking, stage) {
  const items = tracking.partialMaterial?.items?.length ? tracking.partialMaterial.items : parseItems(tracking.material?.description);
  const stages = [...tracking.milestones].sort((a,b) => a.sequence - b.sequence);
  const previous = stages[stages.findIndex(s => String(s._id) === String(stage._id)) - 1];
  return items.filter(materialItem).map(item => {
    const completed = item.quantity > 0 ? done(stage, item) : 0;
    const upstream = item.quantity > 0 ? previous ? done(previous, item) : item.quantity : 0;
    return { ...JSON.parse(JSON.stringify(item)), completed, remaining: item.quantity > 0 ? round(item.quantity - completed) : null,
      available: round(Math.max(0, upstream - completed)) };
  });
}
function applyQuantities(tracking, stage, selections) {
  const rows = stageRows(tracking, stage);
  const seen = new Set();
  if (!Array.isArray(selections) || !selections.length) throw new Error('Select at least one material quantity');
  return selections.map(selection => {
    const row = rows.find(x => x.id === selection.itemId);
    const quantity = Number(selection.quantity);
    if (!row || seen.has(row.id)) throw new Error('Invalid or duplicate material item');
    seen.add(row.id);
    if (!Number.isFinite(quantity) || quantity <= 0 || (row.unit === 'PCS' && !Number.isInteger(quantity))) throw new Error('Enter a valid positive quantity; pieces must be whole numbers');
    if (quantity > row.available + EPS || quantity > row.remaining + EPS) throw new Error(`Quantity exceeds eligible balance for ${row.description}`);
    return { itemId: row.id, quantity, weightKG: row.weightKG == null ? null : round(row.weightKG * quantity / row.quantity) };
  });
}
function recompute(tracking, user, now) {
  const items = tracking.partialMaterial.items.filter(materialItem);
  if (!items.length) throw new Error('No valid material lines found');
  const stages = [...tracking.milestones].sort((a,b) => a.sequence - b.sequence);
  let first;
  let fractions = 0;
  for (const stage of stages) {
    const all = items.every(item => done(stage, item) >= item.quantity - EPS);
    const some = items.some(item => done(stage, item) > EPS);
    if (all) {
      if (!complete(stage)) { stage.status = 'completed'; stage.actualDate = now; stage.completedBy = user; }
    } else {
      stage.actualDate = null; stage.completedBy = null;
      if (!first) first = stage;
      stage.status = some || stage === first ? 'in_progress' : 'pending';
    }
    stage.isCurrent = stage === first;
    fractions += items.reduce((sum,item) => sum + Math.min(1, done(stage,item) / item.quantity), 0) / items.length;
  }
  const current = first || stages[stages.length - 1];
  tracking.currentMilestoneId = current._id;
  tracking.currentStatus = current.code;
  tracking.currentStatusLabel = current.label;
  tracking.progressPercentage = round(fractions / stages.length * 100);
  const fields = {ready_for_dispatch:'actualReadyDate', loading:'actualLoadingDate', shipped:'actualShipDate', delivered:'actualDeliveryDate'};
  for (const [code,field] of Object.entries(fields)) { const stage = stages.find(s => s.code === code); if (stage) tracking[field] = stage.actualDate || null; }
}
module.exports = { parseItems, done, stageRows, applyQuantities, recompute, round, EPS };
