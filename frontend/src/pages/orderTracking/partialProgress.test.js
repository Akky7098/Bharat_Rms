import {materialProgress,weightSummary,hasPartialProgress} from './partialProgress';
test('5000 KG shows 1200 selected and 3800 remaining',()=>{
  expect(weightSummary([{id:'a',quantity:5000,unit:'KG',weightKG:5000,completed:0}],{a:1200})).toEqual({total:5000,completed:0,selected:1200,remaining:3800});
});
test('unknown weight never becomes zero; reversed events do not count',()=>{
  expect(weightSummary([{quantity:2,weightKG:null}])).toBeNull();
  const stage={status:'in_progress',partialEntries:[{items:[{itemId:'a',quantity:1}]},{reversed:true,items:[{itemId:'a',quantity:1}]}]};
  expect(materialProgress({partialMaterial:{items:[{id:'a',quantity:2}]}},stage)[0].remaining).toBe(1);
  expect(hasPartialProgress(stage)).toBe(true);
});
