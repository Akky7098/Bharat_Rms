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
  distinct(field) { return Promise.resolve(field === "material.grade" ? ["EN31"] : ["DB-6 - 100 x 200 - 2 pcs"]); },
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
  assert.equal(trackingFilter.$and.length, 2);
  const date = trackingFilter.$and[0].$or[0].approvedAt;
  assert.equal(date.$gte.toISOString(), '2026-09-30T18:30:00.000Z');
  assert.equal(date.$lte.toISOString(), '2026-10-31T18:29:59.999Z');
  const regex = trackingFilter.$and[1].$or[1].$and[0].$or[0].trackingNumber;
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

test('grade filter combines with mill, status and exports list query', async () => {
  salesFilters = [];
  const result = await service.getAllOrderTrackings({ grade: 'EN31', mill: 'Kesari', status: 'cutting' });
  assert.ok(result.grades.includes('DIN 1.2714/DB6'));
  assert.ok(result.grades.includes('EN31'));
  assert.ok(result.grades.includes('M42'));
  const pattern = trackingFilter.$and[0].$or[0]['material.grade'];
  assert.ok(pattern.test('EN-31'));
  assert.ok(!pattern.test('EN310'));
  assert.deepEqual(trackingFilter.currentStatus, { $in: ['cutting'] });
  assert.deepEqual(trackingFilter.salesOrderId, { $in: ['s1'] });
});

test('grade options and matching support free-text grades and DIN variants', () => {
  const { extractTrackingGrades, trackingGradePattern } = require('../util/orderTrackingGrade');
  assert.deepEqual(extractTrackingGrades(['EN31 - 100 X 200\nMAKE - INDIAN\nDB-6 / 100\nMS - 100', 'DIN 1.2714 - 200']), ['DB6', 'DIN 1.2714/DB6', 'DIN1.2714', 'EN31', 'MS']);
  const din = trackingGradePattern('DIN1.2714');
  assert.ok(din.test('DIN 1.2714 - 100'));
  assert.ok(din.test('1.2714 / DB6'));
  assert.ok(!din.test('1.27140'));
  assert.throws(() => trackingGradePattern('.*'), /Invalid/);
});

test('category restricts grades and matches equivalent designations', async () => {
  salesFilters = [];
  const result = await service.getAllOrderTrackings({ steelCategory: 'tool_and_die_steel', grade: 'DIN 1.2379/D2' });
  assert.ok(result.grades.includes('DIN 1.2379/D2'));
  assert.ok(!result.grades.includes('EN19'));
  assert.ok(trackingFilter.$and[0].$or[0]['material.grade'].test('H-13'));
  assert.ok(trackingFilter.$and[1].$or[0]['material.grade'].test('D2 - 100 x 200'));
  await assert.rejects(service.getAllOrderTrackings({ steelCategory: 'invalid' }), /category/);
});

test('discovers actual material grades beyond the enquiry catalogue', () => {
  const { buildGradeCatalog } = require('../util/orderTrackingGrade');
  const result = buildGradeCatalog(['MAKE - SBE GERMANY M2 - DIA 104 X 500', 'MS 215 x 75 x 30 4 Nos', 'EN8D Dia 127 x 41', 'CUSTOM123 - 100 X 200 X 30 - 1 pcs']);
  assert.ok(result.high_speed_steel.includes('M2'));
  assert.ok(result.carbon_steel.includes('MS'));
  assert.ok(result.carbon_steel.includes('EN8D'));
  assert.ok(result.other.includes('CUSTOM123'));
});
test('returns applied filters so clients can detect an outdated API', async () => {
  salesFilters = [];
  const result = await service.getAllOrderTrackings({ grade: '16MnCr5', steelCategory: 'alloy_steel' });
  assert.deepEqual(result.appliedFilters, { grade: '16MnCr5', steelCategory: 'alloy_steel' });
  const gradePattern = trackingFilter.$and[1].$or[1]['material.description'];
  assert.ok(gradePattern.test('16MnCr5 - 100 X 200'));
  assert.ok(!gradePattern.test('M2 - 104 X 500'));
  assert.ok(!gradePattern.test('D3 - 225 DIA X 1500'));
});

test('multiple grades match either selected grade while retaining category', async () => {
  await service.getAllOrderTrackings({ grade: 'D3,H13', steelCategory: 'tool_and_die_steel' });
  const pattern = trackingFilter.$and[1].$or[0]['material.grade'];
  assert.ok(pattern.test('D3 - 225 DIA'));
  assert.ok(pattern.test('H13 - 40 DIA'));
  assert.ok(!pattern.test('EN19 - 150 DIA'));
  assert.ok(trackingFilter.$and[0].$or);
});

test('discovers non-catalogue grades in inline numbered sales-order materials', () => {
  const {extractTrackingGrades, trackingGradePattern} = require('../util/orderTrackingGrade');
  const text = '1. RCS - 100 X 200 - 1 PCS 2. S60QL - 40 X 200 - 2 PCS 3. XYZ450 - DIA 25 X 1000 - 1 PCS';
  const grades = extractTrackingGrades([text]);
  for (const grade of ['RCS', 'S60QL', 'XYZ450']) {
    assert.ok(grades.includes(grade));
    assert.ok(trackingGradePattern(grade).test(text));
  }
});
