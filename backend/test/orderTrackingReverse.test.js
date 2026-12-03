const test = require('node:test');
const assert = require('node:assert/strict');
const trackingPath = require.resolve('../model/OrderTracking');
const salesPath = require.resolve('../model/salesOrderModel');
const id = '69f3290f9632906e4052b62b';
const stageId = '69f3290f9632906e4052b62c';
let current;
let written;
let conflict = false;
require.cache[trackingPath] = { id: trackingPath, filename: trackingPath, loaded: true, exports: {
  findOne: async () => current,
  findOneAndUpdate: async (filter, update) => { written = {filter, update}; return conflict ? null : update.$set; },
} };
require.cache[salesPath] = { id: salesPath, filename: salesPath, loaded: true, exports: {} };
const { reverseMilestone } = require('../services/orderTrackingService');
const user = {_id: id, name: 'Manager', role: 'manager'};
function fixture(code = 'cutting') {
  conflict = false; written = null;
  const date = new Date('2026-12-03T12:00:00Z');
  const milestones = [
    {_id: id, code: 'planning', sequence: 1, status: 'completed', actualDate: new Date('2026-12-01')},
    {_id: stageId, code, label: code, sequence: 2, status: 'completed', actualDate: date, estimatedDate: new Date('2026-12-01'), completedBy: user},
    {_id: '69f3290f9632906e4052b62d', code: 'delivered', sequence: 3, status: 'in_progress', isCurrent: true, estimatedDate: new Date('2026-12-08'), originalEstimatedDate: new Date('2026-12-06')},
  ];
  milestones.id = value => milestones.find(stage => String(stage._id) === String(value));
  current = {_id: id, __v: 3, updatedAt: date, milestones, currentStatus: 'delivered', progressPercentage: 67,
    activityHistory: [{type:'milestone_completed', status:code, newValue:{actualDate:date,shiftDays:2}}]};
  return current;
}
test('reopens latest stage and reverses completion date shifts with an audit entry', async () => {
  fixture();
  const result = await reverseMilestone({trackingId:id,milestoneId:stageId,user});
  assert.equal(result.currentStatus, 'cutting');
  assert.equal(result.milestones[1].actualDate, null);
  assert.equal(result.milestones[1].completedBy, null);
  assert.equal(result.milestones[1].isCurrent, true);
  assert.equal(result.milestones[2].status, 'pending');
  assert.equal(result.milestones[2].isCurrent, false);
  assert.equal(result.estimatedDeliveryDate.toISOString(), '2026-12-06T00:00:00.000Z');
  assert.equal(result.milestones[2].originalEstimatedDate.toISOString(), '2026-12-06T00:00:00.000Z');
  assert.equal(result.progressPercentage, 33);
  assert.equal(written.filter.__v, 3);
  assert.equal(written.update.$inc.__v, 1);
  assert.equal(written.update.$push.activityHistory.newValue.action, 'completion_reversed');
});
test('clears summary completion date when ready stage is reversed', async () => {
  fixture('ready_for_dispatch'); current.actualReadyDate = new Date();
  const result = await reverseMilestone({trackingId:id,milestoneId:stageId,user});
  assert.equal(result.actualReadyDate, null);
});
test('blocks earlier completions, approval Planning, and later plan revisions', async () => {
  fixture(); current.milestones[2].status = 'completed';
  await assert.rejects(reverseMilestone({trackingId:id,milestoneId:stageId,user}), /most recently/);
  fixture();
  await assert.rejects(reverseMilestone({trackingId:id,milestoneId:id,user}), /Planning/);
  fixture(); current.activityHistory.push({type:'estimated_date_changed'});
  await assert.rejects(reverseMilestone({trackingId:id,milestoneId:stageId,user}), /Plan dates/);
  assert.equal(written, null);
});
test('does not overwrite another worker update or reverse twice', async () => {
  fixture(); conflict = true;
  await assert.rejects(reverseMilestone({trackingId:id,milestoneId:stageId,user}), /order changed/);
  fixture(); current.milestones[1].status = 'in_progress';
  await assert.rejects(reverseMilestone({trackingId:id,milestoneId:stageId,user}), /Only a completed/);
  assert.equal(written, null);
});
test('reopens a delivered order and removes actual delivery date', async () => {
  fixture('delivered'); current.milestones.pop(); current.actualDeliveryDate = new Date();
  const result = await reverseMilestone({trackingId:id,milestoneId:stageId,user});
  assert.equal(result.actualDeliveryDate, null);
  assert.equal(result.progressPercentage, 50);
  assert.equal(result.milestones[1].status, 'in_progress');
});
