const test = require('node:test');
const assert = require('node:assert/strict');
const trackingPath = require.resolve('../model/OrderTracking');
const salesPath = require.resolve('../model/salesOrderModel');
let trackingFilter;
let salesFilters;
let batchLimit;
let batchSort;
let batchRows = [];
const chain = rows => ({
  select() { return this; }, sort(value) { batchSort = value; return this; },
  skip() { return this; }, limit(value) { batchLimit = value; return this; },
  lean() { return Promise.resolve(rows); },
  then(resolve, reject) { return Promise.resolve(rows).then(resolve, reject); },
});
require.cache[trackingPath] = { id: trackingPath, filename: trackingPath, loaded: true, exports: {
  find(filter) { trackingFilter = filter; return chain(filter.salesOrderId ? [] : [{ _id: 't1', salesOrderId: 's1' }]); },
  countDocuments() { return Promise.resolve(1); },
} };
require.cache[salesPath] = { id: salesPath, filename: salesPath, loaded: true, exports: {
  find(filter) { salesFilters.push(filter); return chain(filter.approvalStatus ? batchRows : [{ _id: 's1', steelMill: 'Others', otherSteelMill: 'Custom mill', salesPersonName: 'Renu' }]); },
  distinct(field) { return Promise.resolve(field === 'steelMill' ? ['Others', 'Kesari'] : ['Custom mill']); },
} };
const service = require('../services/orderTrackingService');
test('mill/date/search filters combine and escape search text', async () => {
  salesFilters = [];
  const result = await service.getAllOrderTrackings({ mill: 'Custom mill', fromDate: '2026-10-01', toDate: '2026-10-31', search: 'PO[52] Renu' }, {});
  assert.deepEqual(trackingFilter.salesOrderId, { $in: ['s1'] });
  assert.equal(trackingFilter.$and.length, 3);
  const date = trackingFilter.$and[0].$or[0].approvedAt;
  assert.equal(date.$gte.toISOString(), '2026-09-30T18:30:00.000Z');
  assert.equal(date.$lte.toISOString(), '2026-10-31T18:29:59.999Z');
  const regex = trackingFilter.$and[1].$or[0].trackingNumber;
  assert.ok(regex.test('PO[52]'));
  assert.ok(!regex.test('PO5'));
  assert.deepEqual(result.mills, ['Custom mill', 'Kesari']);
});
test('list enriches rows from sales order without changing stored snapshots', async () => {
  salesFilters = [];
  const result = await service.getAllOrderTrackings({}, {});
  assert.equal(result.items[0].millName, 'Custom mill');
  assert.equal(result.items[0].salesPersonName, 'Renu');
});
test('invalid date ranges are rejected before listing', async () => {
  salesFilters = [];
  await assert.rejects(service.getAllOrderTrackings({ fromDate: '2026-11-01', toDate: '2026-10-01' }), /From date/);
  await assert.rejects(service.getAllOrderTrackings({ fromDate: 'wrong' }), /YYYY-MM-DD/);
});
test('sync uses bounded keyset batches and validates cursors', async () => {
  salesFilters = [];
  batchRows = [];
  const cursor = '69f3290f9632906e4052b62b';
  const result = await service.syncApprovedSalesOrders({ user: {}, cursor, batchSize: 10 });
  assert.equal(batchLimit, 10);
  assert.deepEqual(batchSort, { _id: 1 });
  assert.deepEqual(salesFilters[0]._id, { $gt: cursor });
  assert.equal(result.syncedCount, 0);
  await assert.rejects(service.syncApprovedSalesOrders({ cursor: 'invalid', batchSize: 10 }), /cursor/);
});
test('multiple selected statuses use OR within the status filter', async () => {
  salesFilters = [];
  await service.getAllOrderTrackings({ status: 'cutting,machining,shipped,cutting', mill: 'Kesari' });
  assert.deepEqual(trackingFilter.currentStatus, { $in: ['cutting', 'machining', 'shipped'] });
  assert.deepEqual(trackingFilter.salesOrderId, { $in: ['s1'] });
  await service.getAllOrderTrackings({ status: 'delivered' });
  assert.deepEqual(trackingFilter.currentStatus, { $in: ['delivered'] });
  await service.getAllOrderTrackings({ status: '' });
  assert.equal(trackingFilter.currentStatus, undefined);
});
