const test = require('node:test');
const assert = require('node:assert/strict');
const Model = require('../model/OrderTracking');
const ledger = require('../util/orderTrackingPartial');
const service = require('../services/orderTrackingPartialService');
const user={_id:'69f3290f9632906e4052b62b',name:'Manager',role:'manager'};
let current, conflict;
Model.findOne=async()=>current;
Model.findOneAndUpdate=async(filter,update)=>{
  assert.equal(filter.__v,current.__v);
  assert.equal(filter.updatedAt,current.updatedAt);
  if(conflict)return null;
  current={...current,...JSON.parse(JSON.stringify(update.$set)),__v:current.__v+1,updatedAt:new Date(Date.now()+current.__v+1),activityHistory:[...(current.activityHistory||[]),update.$push.activityHistory]};
  return current;
};
function fixture(description='D3 - 225 DIA X 1500 MM - 2 Pcs @ 155/kg + GST D3 - 145 DIA X 3000 MM - 1 Pcs @ 155/kg + GST') {
  conflict=false;
  current={_id:'69f3290f9632906e4052b62c',__v:0,updatedAt:new Date('2026-12-23T10:00:00Z'),isActive:true,material:{description},milestones:[
    {_id:'planning',sequence:1,code:'planning',label:'Planning',status:'completed',actualDate:new Date()},
    {_id:'cutting',sequence:2,code:'cutting',label:'Cutting',status:'in_progress',isCurrent:true},
    {_id:'machining',sequence:3,code:'machining',label:'Machining',status:'pending'},
    {_id:'shipped',sequence:4,code:'shipped',label:'Shipped',status:'pending'},
    {_id:'delivered',sequence:5,code:'delivered',label:'Delivered',status:'pending'},
  ],currentStatus:'cutting',currentMilestoneId:'cutting'};
}
async function submit(stage,items,requestId='request-0001',extra={}) {
  const preview=await service.preview(current._id,stage);
  return service.update({trackingId:current._id,milestoneId:stage,user,requestId,version:preview.version,
    confirmItems:preview.items.map(row=>({id:row.id,quantity:row.quantity,unit:row.unit})),items,...extra});
}
test('parser separates identical grades with different dimensions and preserves piece count',()=>{
  fixture();const rows=ledger.parseItems(current.material.description);
  assert.equal(rows.length,2);assert.equal(rows[0].quantity,2);assert.equal(rows[1].quantity,1);
  assert.equal(rows[0].weightKG,936.309);assert.equal(rows[1].weightKG,388.857);
});
test('one of two pieces advances independently, never the whole order',async()=>{
  fixture();await submit('cutting',[{itemId:'item-1',quantity:1}]);
  assert.equal(current.currentStatus,'cutting');assert.equal(current.milestones[1].status,'in_progress');
  const preview=await service.preview(current._id,'machining');
  assert.equal(preview.items[0].available,1);assert.equal(preview.items[1].available,0);
  await submit('machining',[{itemId:'item-1',quantity:1}],'request-0002');
  assert.equal(current.currentStatus,'cutting');assert.equal(current.milestones[2].status,'in_progress');
  assert.equal(current.actualShipDate,null);
  await assert.rejects(submit('machining',[{itemId:'item-1',quantity:1}],'request-0003'),/exceeds eligible/);
});
test('all quantities auto-complete cutting, later complete only eligible machining balance',async()=>{
  fixture();await submit('cutting',[{itemId:'item-1',quantity:1}]);
  await submit('machining',[{itemId:'item-1',quantity:1}],'request-0002');
  await submit('cutting',[{itemId:'item-1',quantity:1},{itemId:'item-2',quantity:1}],'request-0003');
  assert.equal(current.milestones[1].status,'completed');assert.equal(current.currentStatus,'machining');
  await submit('machining',null,'request-0004',{completeRemaining:true});
  assert.equal(current.milestones[2].status,'completed');assert.equal(current.currentStatus,'shipped');
});
test('partial shipment and delivery preserve unshipped balance; full delivery reaches 100%',async()=>{
  fixture();await submit('cutting',null,'request-0001',{completeRemaining:true});
  await submit('machining',null,'request-0002',{completeRemaining:true});
  await submit('shipped',[{itemId:'item-1',quantity:1}],'request-0003');
  assert.equal(current.actualShipDate,null);
  await submit('delivered',[{itemId:'item-1',quantity:1}],'request-0004');
  assert.equal(current.currentStatus,'shipped');assert.equal(current.actualDeliveryDate,null);
  await submit('shipped',null,'request-0005',{completeRemaining:true});
  await submit('delivered',null,'request-0006',{completeRemaining:true});
  assert.equal(current.progressPercentage,100);assert.ok(current.actualDeliveryDate);
});
test('submission retry is idempotent, stale version and simultaneous worker writes rejected',async()=>{
  fixture();await submit('cutting',[{itemId:'item-1',quantity:1}]);
  await submit('cutting',[{itemId:'item-1',quantity:1}]);
  assert.equal(current.milestones[1].partialEntries.length,1);
  await assert.rejects(service.update({trackingId:current._id,milestoneId:'cutting',user,requestId:'request-other',version:'2020-01-01',items:[]}),/changed/);
  conflict=true;await assert.rejects(submit('cutting',[{itemId:'item-1',quantity:1}],'request-0002'),/changed/);
});
test('rejects negative, fractional pieces, duplicate items, unknown IDs and excess quantities',async()=>{
  for(const selections of [[{itemId:'item-1',quantity:-1}],[{itemId:'item-1',quantity:.5}],[{itemId:'item-1',quantity:3}],[{itemId:'invalid',quantity:1}],[{itemId:'item-1',quantity:1},{itemId:'item-1',quantity:1}]]){
    fixture();await assert.rejects(submit('cutting',selections));
  }
});
test('reversal is blocked by downstream quantities and can safely undo after downstream reversal',async()=>{
  fixture();await submit('cutting',[{itemId:'item-1',quantity:1}]);
  await submit('machining',[{itemId:'item-1',quantity:1}],'request-0002');
  await assert.rejects(service.reverse({trackingId:current._id,milestoneId:'cutting',user}),/downstream/);
  await service.reverse({trackingId:current._id,milestoneId:'machining',user});
  await service.reverse({trackingId:current._id,milestoneId:'cutting',user});
  assert.equal(ledger.done(current.milestones[1],current.partialMaterial.items[0]),0);
  assert.equal(current.currentStatus,'cutting');
});
test('KG quantities, known weight and remaining balance are preserved without equal distribution',async()=>{
  fixture('EN19 Qty 5000 KG @83/kg');await submit('cutting',[{itemId:'item-1',quantity:1200}]);
  const row=(await service.preview(current._id,'cutting')).items[0];
  assert.equal(row.remaining,3800);assert.equal(current.milestones[1].partialEntries[0].items[0].weightKG,1200);
});
test('unresolved ordered quantities require confirmation; rates never become KG',async()=>{
  fixture('EN19 material @100/kg');
  assert.equal(ledger.parseItems(current.material.description)[0].quantity,null);
  await assert.rejects(submit('cutting',[{itemId:'item-1',quantity:1}]),/valid ordered quantity/);
});
test('Planning, held and cancelled orders cannot accept partial updates',async()=>{
  fixture();await assert.rejects(service.preview(current._id,'planning'),/cannot have partial/);
  for(const status of ['cancelled','on_hold']) { fixture();current.currentStatus=status;await assert.rejects(service.preview(current._id,'cutting'),/Resume/); }
});
test('schema retains material identities and partial audit entries',()=>{
  fixture(); const tracking=new Model({partialMaterial:{items:ledger.parseItems(current.material.description)},milestones:[{sequence:2,code:'cutting',label:'Cutting',partialEntries:[{requestId:'request-0001',items:[{itemId:'item-1',quantity:1}],createdAt:new Date(),performedBy:{userId:user._id,role:'manager'}}]}]});
  assert.equal(tracking.partialMaterial.items[0].quantity,2);assert.equal(tracking.milestones[0].partialEntries[0].items[0].quantity,1);
  assert.equal(tracking.validateSync()?.errors['milestones.0.partialEntries'],undefined);
});
test('inline make headers and unnumbered DIA items are split without dropping material',()=>{
  const rows=ledger.parseItems('MAKE - SBE, GERMANY M2 - DIA 104 X 500 MM - 1 pcs @2300/kg + GST\nEN8D 60 DIA X 273 - 55 pcs @72/kg + GST EN8D 40 DIA X 57 - 55 pcs @72/kg + GST');
  assert.equal(rows.length,3);assert.equal(rows[0].grade,'M2');assert.equal(rows[1].quantity,55);assert.equal(rows[2].quantity,55);
});
test('confirmed material identities stay stable if original source text is later reformatted',async()=>{
  fixture();await submit('cutting',[{itemId:'item-1',quantity:1}]);
  const original=current.partialMaterial.items.map(i=>i.description);
  current.material.description='Source reformatted elsewhere';
  const preview=await service.preview(current._id,'machining');
  assert.deepEqual(preview.items.map(i=>i.description),original);
});
test('missing quantities can be explicitly confirmed but known ordered quantities cannot be rewritten',async()=>{
  fixture('EN19 material @100/kg');
  await submit('cutting',[{itemId:'item-1',quantity:100}],'request-0001',{confirmItems:[{id:'item-1',quantity:5000,unit:'KG'}]});
  assert.equal(current.partialMaterial.items[0].weightKG,5000);
  assert.equal((await service.preview(current._id,'cutting')).items[0].remaining,4900);
  fixture();await assert.rejects(submit('cutting',[{itemId:'item-1',quantity:1}],'request-0001',{confirmItems:[{id:'item-1',quantity:100,unit:'PCS'},{id:'item-2',quantity:1,unit:'PCS'}]}),/cannot be changed/);
});

test('numbered and unnumbered mass orders contain exactly two material lines',()=>{
  for (const prefix of ['1. ', '']) {
    const rows=ledger.parseItems(`${prefix}EN353 - DIA 125 , Qty- 20,000 Kgs at Rs 95.50/kg + 18% Gst ${prefix ? '2. ' : ''}EN 19 - DIA 150 , Qty- 10,000 Kgs at Rs 85/kg +18% Gst`);
    assert.equal(rows.length,2);
    assert.deepEqual(rows.map(r=>r.quantity),[20000,10000]);
  }
});
test('stored numbering artifacts are ignored without changing real material IDs',()=>{
  fixture();
  current.partialMaterial={items:[{id:'item-1',description:'1.',quantity:0,weightKG:0,unit:'KG'},{id:'item-2',description:'EN353',quantity:20000,weightKG:20000,unit:'KG'}]};
  assert.deepEqual(ledger.stageRows(current,current.milestones[1]).map(r=>r.id),['item-2']);
});
