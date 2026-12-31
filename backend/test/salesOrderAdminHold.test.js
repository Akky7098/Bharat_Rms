const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {createRequire} = require('node:module');
const path = require('node:path');
function load(file, overrides) {
  const filename = path.resolve(__dirname, '..', 'services', file);
  const original = createRequire(filename);
  const module = {exports:{}};
  vm.runInNewContext(fs.readFileSync(filename,'utf8'), {module,exports:module.exports,require:name => Object.hasOwn(overrides,name) ? overrides[name] : original(name), console:{log(){}}, process, setImmediate:()=>{}, setTimeout, clearTimeout}, {filename});
  return module.exports;
}
const quiet = {'./pdfService':{generateSalesOrderPdf:async()=>({fileName:'test.pdf',filePath:'/test.pdf',fileUrl:'/test.pdf'})}, './whatsappApprovalService':{}, './customerOrderTrackingService':{}, './notificationService':{}};
const final = load('finalApprovalService.js', quiet);
let order;
const model = {findById:()=>({populate:async()=>order,then:(resolve,reject)=>Promise.resolve(order).then(resolve,reject)})};
const service = load('salesOrderService.js', {...quiet,'../model/salesOrderModel':model,'../model/enquiryModel':{},'./finalApprovalService':final});
const md = {_id:'md-id',name:'MD Sir',email:'md@example.com'};
function fixture(status='rejected_by_admin') {
  order = {_id:'order-id',approvalStatus:status,isEditableBySalesPerson:true,approvalHistory:[{role:'admin',action:'admin_rejected',comment:'Check payment'}],adminApproval:{rejectionComment:'Check payment'},salesPersonId:'sales-id',companyName:'Example',save:async function(){return this;}};
}
test('MD approves admin-held order, locks editing and retains admin hold history',async()=>{
  fixture(); const result=await service.approveSalesOrderByManager('order-id',md);
  assert.equal(result.approvalStatus,'approved');
  assert.equal(result.isEditableBySalesPerson,false);
  assert.equal(result.managerApproval.managerId,'md-id');
  assert.equal(result.adminApproval.rejectionComment,'Check payment');
  assert.equal(result.approvalHistory[0].action,'admin_rejected');
});
test('MD holds admin-held order and keeps salesperson edit available',async()=>{
  fixture();const result=await service.rejectSalesOrderByManager('order-id','Revise PO',{managerId:'md-id',managerName:'MD Sir'});
  assert.equal(result.approvalStatus,'rejected_by_manager');
  assert.equal(result.isEditableBySalesPerson,true);
  assert.equal(result.managerApproval.rejectionComment,'Revise PO');
});
test('final approval and hold flows accept admin-held orders directly',async()=>{
  fixture();await final.finalApproveSalesOrder(order,{managerId:'md-id'},'whatsapp');
  assert.equal(order.approvalStatus,'approved');assert.equal(order.isEditableBySalesPerson,false);
  fixture();await final.holdSalesOrderByMd(order,'Revise PO',{managerId:'md-id'},'whatsapp');
  assert.equal(order.approvalStatus,'rejected_by_manager');assert.equal(order.isEditableBySalesPerson,true);
});
test('already approved orders still reject manager approve/hold and salesperson edit',async()=>{
  fixture('approved');order.isEditableBySalesPerson=false;
  await assert.rejects(service.approveSalesOrderByManager('order-id',md),/not pending/);
  await assert.rejects(service.rejectSalesOrderByManager('order-id','Hold',{managerId:'md-id'}),/not pending/);
  await assert.rejects(service.updateSalesOrder('order-id',{},md),/cannot be edited/);
});

test('salesperson can still edit and resubmit an admin-held order',async()=>{
  fixture();const result=await service.updateSalesOrder('order-id',{poNumber:'PO-REVISED'},{_id:'sales-id',name:'Salesperson'});
  assert.equal(result.approvalStatus,'pending_admin_review');
  assert.equal(result.isEditableBySalesPerson,false);
  assert.equal(result.poNumber,'PO-REVISED');
  assert.ok(result.approvalHistory.some(item=>item.action==='resubmitted'));
});
test('an edit opened before MD approval cannot overwrite the final approval',async()=>{
  fixture();
  order.save=async function(){assert.equal(this.$where.approvalStatus,'rejected_by_admin');assert.equal(this.$where.isEditableBySalesPerson,true);throw new Error('Order changed; refresh');};
  await assert.rejects(service.updateSalesOrder('order-id',{poNumber:'STALE'},{_id:'sales-id'}),/Order changed/);
});

test('sales order grades filter rows, counts and summaries using tracking aliases', async () => {
  const matches = [];
  const grades = load('salesOrderService.js', {...quiet,
    '../model/enquiryModel': {}, './finalApprovalService': final,
    '../model/salesOrderModel': {
      countDocuments: async filter => { matches.push(filter); return 1; },
      aggregate: async pipeline => { matches.push(pipeline[0].$match); return []; },
      distinct: async scope => { assert.equal(scope.sizeGradeQuantityRate, undefined); assert.equal(scope.companyName, undefined); return ['EN 19 - DIA 25 X 1000 MM - 1 PCS', 'SCM420 - DIA 30 X 500 - 2 PCS']; },
    },
  });
  for (const grade of ['EN19,D3', ['EN19', 'D3']]) {
    matches.length = 0;
    const result = await grades.getAllSalesOrders({grade}, {role:'super_admin'});
    assert.equal(result.pagination.totalRecords, 1);
    for (const filter of matches) {
      assert.ok(filter.sizeGradeQuantityRate.test('EN 19 - DIA 25 X 1000'));
      assert.ok(filter.sizeGradeQuantityRate.test('D3 - 100 DIA X 500'));
      assert.equal(filter.sizeGradeQuantityRate.test('EN31 - 25 DIA'), false);
      assert.equal(filter.isActive.$ne, false);
    }
    assert.ok(Object.values(result.gradeCatalog).flat().includes('EN19'));
    assert.ok(result.grades.includes('SCM420'));
    assert.ok(result.grades.includes('EN19'));
  }
});

test('MD can approve own held order without resubmission and retains hold history', async () => {
  fixture('rejected_by_manager');
  order.managerApproval = { rejectionComment: 'Await payment' };
  const result = await service.approveSalesOrderByManager('order-id', md);
  assert.equal(result.approvalStatus, 'approved');
  assert.equal(result.isEditableBySalesPerson, false);
  assert.equal(result.managerApproval.rejectionComment, 'Await payment');
});
test('salesperson can still edit and resubmit an MD-held order', async () => {
  fixture('rejected_by_manager');
  const result = await service.updateSalesOrder('order-id', {poNumber:'REVISED'}, {_id:'sales-id',name:'Salesperson'});
  assert.equal(result.approvalStatus, 'pending_admin_review');
});
