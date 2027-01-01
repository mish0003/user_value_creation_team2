import {describe,it,expect} from 'vitest';
import {customerContact} from '../src/lib/customerContact.js';
const number='ORD-2026-000001';
const contact={name:'Account Customer',email:'customer@example.test',phone:'+31 612345678'};
function row(data:object,source='webshop',at='2026-12-19T10:00:00Z'){return {source,messageType:'order_created',sentAt:new Date(at),envelope:JSON.stringify({data:{order_number:number,...data}})};}
describe('agreed order_created contact',()=>{
 it('uses the account contact instead of the delivery recipient',()=>expect(customerContact(number,[row({contact,delivery_address:{recipient_name:'Different Recipient'}})])).toEqual(contact));
 it('does not expose another order or another sender contact',()=>{expect(customerContact('ORD-2026-000002',[row({contact})])).toBeNull();expect(customerContact(number,[row({contact},'dhl')])).toBeNull();});
 it('leaves legacy or incomplete contacts unavailable',()=>{expect(customerContact(number,[row({delivery_address:{recipient_name:'Recipient'}})])).toBeNull();expect(customerContact(number,[row({contact:{name:'Customer'}})])).toBeNull();});
 it('uses the newest partner timestamp rather than arrival order',()=>expect(customerContact(number,[row({contact:{...contact,name:'New'}}),row({contact},'webshop','2026-12-18T10:00:00Z')])?.name).toBe('New'));
});
