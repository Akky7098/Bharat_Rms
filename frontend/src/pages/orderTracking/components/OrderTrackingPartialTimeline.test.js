import React from 'react';
import {render,screen} from '@testing-library/react';
import '@testing-library/jest-dom';
import OrderTrackingTimeline from './OrderTrackingTimeline';
jest.mock('../../../services/orderTrackingService',()=>({markMilestoneDoneNow:jest.fn(),reverseTrackingMilestone:jest.fn()}));
const tracking={_id:'a',currentStatus:'cutting',currentMilestoneId:'cutting',partialMaterial:{items:[{id:'item-1',quantity:2,unit:'PCS',description:'D3 225 DIA 1500',weightKG:936}]},milestones:[
 {_id:'planning',code:'planning',label:'Planning',sequence:1,status:'completed',actualDate:'2026-12-01'},
 {_id:'cutting',code:'cutting',label:'Cutting',sequence:2,status:'in_progress',isCurrent:true,partialEntries:[{items:[{itemId:'item-1',quantity:1}]}]},
 {_id:'machining',code:'machining',label:'Machining',sequence:3,status:'pending'},
 {_id:'shipped',code:'shipped',label:'Shipped',sequence:4,status:'pending'},
]};
test('machining can accept cut material while cutting remains current; shipping cannot skip machining',()=>{
 render(<OrderTrackingTimeline tracking={tracking}/>);
 expect(screen.getByRole('button',{name:'Partial Cutting'})).toBeInTheDocument();
 expect(screen.getByRole('button',{name:'Partial Machining'})).toBeInTheDocument();
 expect(screen.queryByRole('button',{name:'Partial Shipped'})).not.toBeInTheDocument();
 expect(screen.getByText('Partial')).toBeInTheDocument();
 expect(screen.getByRole('button',{name:'Reverse latest quantity update'})).toBeInTheDocument();
});
