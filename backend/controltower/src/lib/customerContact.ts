export interface CustomerContact { name: string; email: string; phone: string }
interface Row {source:string;messageType:string;sentAt:Date;envelope:string}
export function customerContact(number:string, rows:Row[]):CustomerContact|null {
  const row=rows.filter(row=>row.source==='webshop' && row.messageType==='order_created')
    .filter(row=>JSON.parse(row.envelope).data.order_number===number)
    .sort((a,b)=>b.sentAt.getTime()-a.sentAt.getTime())[0];
  const contact=row ? JSON.parse(row.envelope).data.contact : null;
  if (!contact || !['name','email','phone'].every(key=>typeof contact[key]==='string' && contact[key].trim())) return null;
  return {name:contact.name.trim(),email:contact.email.trim(),phone:contact.phone.trim()};
}
