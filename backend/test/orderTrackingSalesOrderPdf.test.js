const test = require('node:test');
const assert = require('node:assert/strict');
const trackingPath = require.resolve('../model/OrderTracking');
const salesPath = require.resolve('../model/salesOrderModel');
const id = '69f3290f9632906e4052b62b';
const salesId = '69f3290f9632906e4052b62c';
let salesOrder;
let lookedUpId;
require.cache[trackingPath] = { id: trackingPath, filename: trackingPath, loaded: true, exports: {
  findOne: () => ({ lean: async () => ({ _id: id, salesOrderId: salesId }) }),
} };
require.cache[salesPath] = { id: salesPath, filename: salesPath, loaded: true, exports: {
  findById(value) {
    lookedUpId = value;
    return { select: () => ({ lean: async () => salesOrder }) };
  },
} };
const { getOrderTrackingById } = require('../services/orderTrackingService');
test('detail uses linked salesOrderId and the same PDF priority as Sales Order module', async () => {
  salesOrder = {pdf: {fileUrl:'/uploads/exact.pdf'}, finalSalesOrderPackage:{fileUrl:'/uploads/package.pdf'}, updatedAt:'2026-12-23'};
  const detail = await getOrderTrackingById(id);
  assert.equal(lookedUpId, salesId);
  assert.equal(detail.salesOrderPdf.fileUrl, '/uploads/exact.pdf');
  assert.equal(detail.salesOrderPdf.updatedAt, '2026-12-23');
});
test('supports existing package URL and leaves missing/deleted order unavailable', async () => {
  salesOrder = {finalSalesOrderPackage:{fileUrl:'/uploads/exact-package.pdf'}};
  assert.equal((await getOrderTrackingById(id)).salesOrderPdf.fileUrl, '/uploads/exact-package.pdf');
  salesOrder = null;
  assert.equal((await getOrderTrackingById(id)).salesOrderPdf, null);
});
test('untouched detail includes calculated order weight from linked sales material', async () => {
  salesOrder={sizeGradeQuantityRate:'EN19 - 40 DIA X 5900 MM - 1 PCS @190/kg'};
  assert.equal((await getOrderTrackingById(id)).orderWeightKG,58.198);
});
