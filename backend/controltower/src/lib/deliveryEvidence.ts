export interface DeliveryEvent { messageType: string; source: string; envelope: string; sentAt: Date; id?: number }
// The two upstream DHL legs are feed evidence, not customer delivery evidence.
export function deliveryEvidence(orderNumber: string, rows: DeliveryEvent[]) {
  const related = rows.filter(row => row.source === 'dhl').map(row => ({row, data: JSON.parse(row.envelope).data}))
    .filter(({data}) => data.order_number === orderNumber && (!data.leg || data.leg === 'print_to_customer'))
    .sort((a,b) => b.row.sentAt.getTime()-a.row.sentAt.getTime() || (b.row.id??0)-(a.row.id??0));
  function value(type: string, field: string) {
    const found = related.find(({row,data}) => row.messageType === type && typeof data[field] === 'string' && Number.isFinite(Date.parse(data[field])));
    return found ? found.data[field] as string : null;
  }
  return { eta: value('in_transit','eta'), deliveredAt: value('delivered','delivered_at') };
}
