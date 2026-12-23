const OrderTracking = require('../model/OrderTracking');
const ledger = require('../util/orderTrackingPartial');
const snapshot = user => ({ userId: user?._id || user?.id || user?.userId, name: user?.name || '', email: user?.email || '', role: user?.role || 'user' });
function active(tracking, stage) {
  if (!tracking || !stage) throw new Error('Order or stage not found');
  if (tracking.isOnHold || ['on_hold','cancelled'].includes(tracking.currentStatus)) throw new Error('Resume the order before updating progress');
  if (stage.code === 'planning' || stage.status === 'skipped') throw new Error('This stage cannot have partial progress');
}
async function load(trackingId, milestoneId) {
  const tracking = await OrderTracking.findOne({ _id: trackingId, isActive: true });
  const stage = tracking?.milestones.find(s => String(s._id) === String(milestoneId));
  active(tracking, stage);
  return { tracking, stage };
}
async function preview(trackingId, milestoneId) {
  const {tracking, stage} = await load(trackingId, milestoneId);
  return { items: ledger.stageRows(tracking, stage), initialized: Boolean(tracking.partialMaterial?.items?.length),
    version: new Date(tracking.updatedAt).toISOString(), sourceText: tracking.material?.description || '',
    stageLabel: stage.label };
}
async function save(tracking, event) {
  const fields = ['partialMaterial','milestones','currentStatus','currentStatusLabel','currentMilestoneId','progressPercentage','actualReadyDate','actualLoadingDate','actualShipDate','actualDeliveryDate'];
  const changes = Object.fromEntries(fields.map(field => [field, tracking[field]]));
  changes.lastUpdatedBy = event.updatedBy;
  const result = await OrderTracking.findOneAndUpdate({ _id: tracking._id, isActive: true, updatedAt: tracking.updatedAt,
    __v: tracking.__v == null ? {$exists:false} : tracking.__v },
    {$set: changes, $inc: {__v:1}, $push: {activityHistory: event}}, {new:true, runValidators:true});
  if (!result) throw new Error('This order changed. Refresh the quantities and try again');
  return result;
}
function initialize(tracking, input, user) {
  if (tracking.partialMaterial?.items?.length) return;
  const parsed = ledger.parseItems(tracking.material?.description);
  if (!parsed.length) throw new Error('No material lines could be identified. Correct the material details before partial processing');
  if (!input.confirmItems || input.confirmItems.length !== parsed.length) throw new Error('Confirm every material line and ordered quantity before starting partial tracking');
  const items = parsed.map((row,index) => {
    const confirmed = input.confirmItems[index];
    if (confirmed.id !== row.id) throw new Error('Material lines changed; reload the popup');
    const quantity = Number(confirmed.quantity);
    const unit = row.needsConfirmation ? confirmed.unit : row.unit;
    if (!['PCS','KG','M'].includes(unit) || !Number.isFinite(quantity) || quantity <= 0 || (unit === 'PCS' && !Number.isInteger(quantity))) throw new Error('Confirm a valid ordered quantity for every material line');
    if (!row.needsConfirmation && (quantity !== row.quantity || unit !== row.unit)) throw new Error('Parsed ordered quantities cannot be changed here; correct the Sales Order first');
    return {...row, quantity, unit, weightKG: row.needsConfirmation && unit === 'KG' ? quantity : row.weightKG,
      weightSource: row.needsConfirmation && unit === 'KG' ? 'CONFIRMED_KG' : row.weightSource};
  });
  tracking.partialMaterial = {sourceText: tracking.material?.description || '', confirmedAt: new Date(), confirmedBy:user, items};
}
async function update({trackingId, milestoneId, user, ...input}) {
  const {tracking, stage} = await load(trackingId, milestoneId);
  if (typeof input.requestId !== 'string' || !/^[\w-]{8,100}$/.test(input.requestId)) throw new Error('A valid submission ID is required');
  // Request IDs span the whole order. Retrying a successful request never adds quantity twice.
  if (tracking.milestones.some(s => (s.partialEntries || []).some(e => e.requestId === input.requestId))) return tracking;
  if (!input.version || new Date(input.version).getTime() !== new Date(tracking.updatedAt).getTime()) throw new Error('This order changed. Refresh the quantities and try again');
  if (['completed','skipped'].includes(stage.status)) throw new Error('This stage is already completed');
  const actor = snapshot(user);
  initialize(tracking, input, actor);
  const selections = input.completeRemaining === true ? ledger.stageRows(tracking, stage).filter(row => row.available > ledger.EPS).map(row => ({itemId:row.id, quantity:row.available})) : input.items;
  const lines = ledger.applyQuantities(tracking, stage, selections);
  const now = new Date();
  const entry = {requestId:input.requestId, items:lines, comment:String(input.comment || '').slice(0,2000), createdAt:now, performedBy:actor, reversed:false};
  stage.partialEntries = [...(stage.partialEntries || []), entry];
  stage.updatedAt = now;
  ledger.recompute(tracking, actor, now);
  const isComplete = stage.status === 'completed';
  return save(tracking, {type:'milestone_updated', status:stage.code,
    message:`${stage.label}: ${isComplete ? 'all material completed' : 'partial quantity completed'} by ${actor.name || 'user'}.`,
    newValue:{action:'partial_quantity_completed', ...entry}, updatedBy:actor, createdAt:now});
}
async function reverse({trackingId, milestoneId, user}) {
  const {tracking, stage} = await load(trackingId, milestoneId);
  const entries = stage.partialEntries || [];
  const entry = [...entries].reverse().find(e => !e.reversed);
  if (!entry) throw new Error('No partial update is available to reverse for this stage');
  for (const line of entry.items) {
    const item = tracking.partialMaterial.items.find(i => i.id === line.itemId);
    const after = ledger.done(stage,item) - line.quantity;
    const future = tracking.milestones.filter(s => s.sequence > stage.sequence);
    if (future.some(s => ledger.done(s,item) > after + ledger.EPS)) throw new Error('Reverse downstream quantities for these items first');
  }
  entry.reversed = true;
  // Avoid the legacy full-completion fallback after reversing a quantity event.
  stage.actualDate = null; stage.status = 'in_progress';
  const actor = snapshot(user); const now = new Date();
  ledger.recompute(tracking, actor, now);
  return save(tracking, {type:'milestone_updated',status:stage.code,
    message:`Latest partial update for ${stage.label} reversed by ${actor.name || 'user'}.`,
    newValue:{action:'partial_quantity_reversed',requestId:entry.requestId, items:entry.items},updatedBy:actor,createdAt:now});
}
module.exports = {preview, update, reverse};
