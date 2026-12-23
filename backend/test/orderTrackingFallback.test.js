const test = require('node:test');
const assert = require('node:assert/strict');
const trackingPath = require.resolve('../model/OrderTracking');
const Tracking = require(trackingPath);
let created = 0;
require.cache[trackingPath] = { id: trackingPath, filename: trackingPath, loaded: true, exports: {
  findOne(filter) {
    if (filter.salesOrderId) return Promise.resolve(null);
    return { sort() { return this; }, select() { return this; }, lean: async () => null };
  },
  async create(data) {
    const doc = new Tracking(data);
    await doc.validate();
    doc.save = async () => doc;
    created++;
    return doc;
  },
} };
const service = require('../services/orderTrackingService');
const actor = { _id: '69f3290f9632906e4052b62b', name: 'Test approver', role: 'super_admin' };
const order = { _id: '69f3290f9632906e4052b62c', approvalStatus: 'approved', companyName: 'Test customer', supplyCondition: 'as_per_standard', managerApproval: { approvedAt: new Date('2026-12-17T00:00:00Z') } };
test('blocked alloy order syncs as pending NHO and keeps source order unchanged', async () => {
  const source = { ...order, sizeGradeQuantityRate: '1.EN19 DIA 75MM Qty=30 Mtr' };
  const result = await service.createFromApprovedSalesOrder({ salesOrder: source, approvedBy: actor });
  assert.equal(result.orderType, 'N.H.O.');
  assert.equal(result.processType, 'NHO_PENDING');
  assert.equal(result.estimatedDeliveryDate, null);
  assert.match(result.activityHistory[0].message, /Category fallback/);
  assert.equal(source.trackingOrderType, undefined);
});
test('blocked tool steel order uses HO; valid mill route remains unchanged', async () => {
  const tool = await service.createFromApprovedSalesOrder({ salesOrder: { ...order, sizeGradeQuantityRate: 'D2 - 100 X 200 X 30 - 1 pcs' }, approvedBy: actor });
  assert.equal(tool.orderType, 'H.O.');
  assert.equal(tool.processType, 'H_O');
  const valid = await service.createFromApprovedSalesOrder({ salesOrder: { ...order, trackingOrderType: 'N.H.O.', supplyCondition: 'as_forged', sizeGradeQuantityRate: 'D2 100 KG' }, approvedBy: actor });
  assert.equal(valid.processType, 'AS_FORGED');
});
test('unapproved orders cannot use the fallback', async () => {
  const before = created;
  await assert.rejects(service.createFromApprovedSalesOrder({ salesOrder: { ...order, approvalStatus: 'pending_admin_review' }, approvedBy: actor }), /Only approved/);
  assert.equal(created, before);
});
