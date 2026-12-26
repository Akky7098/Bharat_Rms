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
test('excess quantities cannot inflate weight previews',()=>{
  expect(weightSummary([{id:'a',description:'D3',quantity:1,available:1,remaining:1,unit:'PCS',weightKG:468}],{a:2})).toBeNull();
});

test('header quantities cover untouched, partial and fully completed stages',()=>{
 const {headerWeightSummary}=require('./partialProgress');
 const tracking={parsedMaterialItems:[{id:'a',description:'EN19',quantity:5000,unit:'KG',weightKG:5000}]};
 expect(headerWeightSummary(tracking,{status:'pending'}).remaining).toBe(5000);
 expect(headerWeightSummary(tracking,{status:'pending'}).completed).toBe(0);
 expect(headerWeightSummary(tracking,{status:'completed'}).completed).toBe(5000);
 expect(headerWeightSummary(tracking,{status:'completed'}).remaining).toBe(0);
 expect(headerWeightSummary(tracking,{status:'in_progress',partialEntries:[{items:[{itemId:'a',quantity:1200}]}]}).remaining).toBe(3800);
 expect(headerWeightSummary({parsedMaterialItems:[{id:'a',description:'Unknown',quantity:1,weightKG:null}]},{})).toBeNull();
});
test('untouched order uses known full order weight when item quantities are unresolved',()=>{
 const {headerWeightSummary}=require('./partialProgress');
 const tracking={orderWeightKG:5000,parsedMaterialItems:[{id:'a',description:'Steel',quantity:null,weightKG:null}]};
 expect(headerWeightSummary(tracking,{status:'pending'})).toMatchObject({completed:0,remaining:5000});
 expect(headerWeightSummary(tracking,{status:'completed'})).toMatchObject({completed:5000,remaining:0});
});

test('ignores empty list numbering without hiding incomplete material lines',()=>{
 const {isMaterialItem}=require('./partialProgress');
 ['1.', '1. 1.', '1.1', '', ' 2) '].forEach(description=>expect(isMaterialItem({description})).toBe(false));
 ['EN353 - DIA 125', 'EN19', '1.2379 - 40 DIA X 500'].forEach(description=>expect(isMaterialItem({description})).toBe(true));
});
