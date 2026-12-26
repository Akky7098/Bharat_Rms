import React from 'react';
import {render,screen} from '@testing-library/react';
import '@testing-library/jest-dom';
import StageQuantityCard from './StageQuantityCard';
test('stage balance uses recorded completion and excludes stored numbering artifacts',()=>{
 render(<StageQuantityCard tracking={{partialMaterial:{items:[{id:'junk',description:'1.',quantity:0,weightKG:0},{id:'steel',description:'EN353',unit:'KG',quantity:5000,weightKG:5000}]},milestones:[{_id:'stage',code:'machining',label:'Machining',sequence:2,status:'in_progress',partialEntries:[{items:[{itemId:'steel',quantity:1200}]}]}]}}/>);
 expect(screen.getByText('Machining')).toBeInTheDocument();
 expect(screen.getByText('1,200 KG')).toBeInTheDocument();
 expect(screen.getByText('3,800 KG')).toBeInTheDocument();
});
test('shows only the latest updated stage, including a reversal',()=>{
 const tracking={partialMaterial:{items:[{id:'a',description:'D3',quantity:2,weightKG:100}]},milestones:[
 {_id:'cut',code:'cutting',label:'Cutting',isCurrent:true,status:'in_progress',partialEntries:[{createdAt:'2026-12-25',items:[{itemId:'a',quantity:1}]}]},
 {_id:'machine',code:'machining',label:'Machining',status:'pending'}],activityHistory:[{type:'milestone_updated',status:'machining',createdAt:'2026-12-26',newValue:{action:'partial_quantity_reversed'}}]};
 render(<StageQuantityCard tracking={tracking}/>);
 expect(screen.getByText('Machining')).toBeInTheDocument();
 expect(screen.queryByText('Cutting')).not.toBeInTheDocument();
 expect(screen.getByText('100 KG')).toBeInTheDocument();
 expect(screen.getByText('Ready')).toBeInTheDocument();
 expect(screen.getByText('Left')).toBeInTheDocument();
});
