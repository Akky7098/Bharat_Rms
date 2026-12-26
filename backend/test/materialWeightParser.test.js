const test = require('node:test');
const assert = require('node:assert/strict');
const { parseQuantityToKG, extractSalesOrderItems } = require('../services/managementOrderAnalyticsService');
test('metre quantity with diameter gives theoretical steel KG, excluding rate', () => {
  const result = parseQuantityToKG('1.EN19 DIA 75MM Qty= 30 Mtr--83/Kg + GST Extra');
  assert.equal(result.quantityKG, 1040.344);
  assert.equal(result.source, 'CALCULATED_TOTAL_LENGTH');
});
test('round, rectangular and thickness suffix notation', () => {
  assert.equal(parseQuantityToKG('EN8D - 60 DIA X 273 - 55 pcs @ 72/kg + GST').quantityKG, 333.243);
  assert.equal(parseQuantityToKG('EN31 - 275 X 205 X 20TH - 2 nos. @ 100/kg + GST').quantityKG, 17.702);
  assert.equal(parseQuantityToKG('P20/1.2311 - 600 X 540 X 370 - 1 nos. @192/kg').quantityKG, 941.058);
});
test('explicit mass wins, prices are not quantity, missing dimensions stay unresolved', () => {
  assert.equal(parseQuantityToKG('EN19 Qty 1,000 KG @ 83/kg').quantityKG, 1000);
  assert.equal(parseQuantityToKG('EN19 2 MT @ 83/kg').quantityKG, 2000);
  assert.equal(parseQuantityToKG('EN19 @100/- per kg'), null);
  assert.equal(parseQuantityToKG('EN19 Qty 30 Mtr'), null);
});
test('grade names normalize spacing and numbered material lines', () => {
  const rows = extractSalesOrderItems({sizeGradeQuantityRate:'1.EN19 DIA 75MM Qty=30 Mtr\nDIN 1.2714 - 100 X 200 X 30 - 1 pcs\nMAKE - INDIAN'});
  assert.equal(rows[0].grade, 'EN19');
  assert.equal(rows[1].grade, 'DIN1.2714');
  assert.equal(rows[2].grade, 'UNIDENTIFIED');
});

test('fallback alloy category is detected without confusing EN8 with EN80', () => {
  const { categoriesForMaterial } = require('../util/orderTrackingGrade');
  assert.deepEqual(categoriesForMaterial('1.EN19 DIA 75MM Qty=30 Mtr'), ['alloy_steel']);
  assert.deepEqual(categoriesForMaterial('D2/1.2379 - 100 X 200 X 30 - 1 pcs'), ['tool_and_die_steel']);
});
test('pending NHO flow has no invented production or delivery dates', () => {
  const { generateMilestones } = require('../services/orderTrackingService');
  const rows = generateMilestones({ processType: 'NHO_PENDING', approvedAt: new Date('2026-12-17T00:00:00Z') });
  assert.equal(rows[0].code, 'planning');
  assert.ok(rows.slice(1).every(row => row.estimatedDate === null && row.originalEstimatedDate === null));
});

test('complete H13 screenshot order totals every material line', () => {
  const { getOrderQuantityInfo } = require('../services/managementOrderAnalyticsService');
  const result = getOrderQuantityInfo({ sizeGradeQuantityRate: [
    'H13/1.2344 - 40 DIA X 5900 mm - 1 pcs @ 190/kg + GST',
    'H13/1.2344 - 55 DIA X 3000 mm - 1 pcs @ 190/kg + GST',
    'H13/1.2344 - 60 DIA X 5500 mm - 2 pcs @ 190/kg + GST',
  ].join('\n') });
  assert.equal(result.totalKG, 358.279);
  assert.equal(result.fullyParsed, true);
  assert.equal(result.grades.get('H13'), 358.279);
});
test('complete D2 screenshot order totals every material line', () => {
  const { getOrderQuantityInfo } = require('../services/managementOrderAnalyticsService');
  const result = getOrderQuantityInfo({ sizeGradeQuantityRate: [
    'D2/1.2379 - 16 DIA X 6000 mm - 4 pcs @ 282/kg + GST',
    'D2/1.2379 - 20 DIA X 5000 mm - 3 pcs @ 282/kg + GST',
    'D2/1.2379 - 25 DIA X 5000 mm - 2 pcs @ 282/kg + GST',
  ].join('\n') });
  assert.equal(result.totalKG, 113.399);
  assert.equal(result.fullyParsed, true);
});
for (const line of [
  'EN19 DIA 40 X 5900 mm - 1 pcs @ 190/kg',
  'H13 - 40 DIA 5900 - 1 pc @190/kg',
  'H13 - 40 DIA5900 - 1 pc @190/kg',
  'H13 — 40 DIA × 5900 mm — 1 pc @190/kg',
]) test(`diameter notation: ${line}`, () => {
  assert.equal(parseQuantityToKG(line)?.quantityKG, 58.198);
});

for (const symbol of ['Ø','ø','⌀','Φ']) test(`diameter symbol ${symbol}`,()=>{
  assert.equal(parseQuantityToKG(`H13 - ${symbol}40 X 5900 MM - 1 pc @190/kg`)?.quantityKG,58.198);
  assert.equal(parseQuantityToKG(`H13 - 40${symbol} X 5900 MM - 1 pc @190/kg`)?.quantityKG,58.198);
});

for (const notation of ['DIA', 'Ø', 'ø', '⌀', 'Φ', 'φ', '∅']) test(`total metre length after equals with ${notation}`,()=>{
  const text = `1.HCHCR/D3 ${notation}100 MM = 30 MTR--165/Kg + GST Extra`;
  assert.equal(parseQuantityToKG(text)?.quantityKG,1849.5);
  const {getOrderQuantityInfo}=require('../services/managementOrderAnalyticsService');
  assert.equal(getOrderQuantityInfo({sizeGradeQuantityRate:text}).totalKG,1849.5);
});

test('rough round bar converts metre length per piece without reading rate as weight',()=>{
 assert.equal(parseQuantityToKG('D2 ROUGH SIZE Ø75 X 5 MTR QTY: 01 NOS @285/kg + Gst').quantityKG,173.391);
 assert.equal(parseQuantityToKG('D2 ROUGH SIZE 75 DIA X 5 MTR QTY: 02 NOS @285/kg + Gst').quantityKG,346.781);
 assert.equal(parseQuantityToKG('DIA 56 X 20 length at Rs 77/kg + GST'),null);
});
