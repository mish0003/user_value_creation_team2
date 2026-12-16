// Rules for a goods receipt from Hong Kong (WH-08, US-WH-09).

// Where the received stock was before it arrived in Middelburg.
// It comes off "in transit" first (dispatched by Hong Kong); whatever is left comes off "Hong Kong"
// (the warehouse was not told yet that it was dispatched). Neither location goes below 0,
// so total owned only grows when more arrives than the warehouse knew about.
export function receiptSources(receivedQuantity: number, quantityInTransit: number, quantityHongKong: number) {
  const fromInTransit = Math.min(receivedQuantity, quantityInTransit);
  const fromHongKong = Math.min(receivedQuantity - fromInTransit, quantityHongKong);
  return { fromInTransit, fromHongKong };
}

// More or less arrived than was ordered: the warehouse saves a QUANTITY_MISMATCH alert (warehouse ERD)
export function isQuantityMismatch(requestedQuantity: number, receivedQuantity: number): boolean {
  return requestedQuantity !== receivedQuantity;
}

// The message of the QUANTITY_MISMATCH alert
export function quantityMismatchMessage(poNumber: string, sku: string, requestedQuantity: number, receivedQuantity: number): string {
  return `${poNumber}: received ${receivedQuantity} of ${sku}, but ${requestedQuantity} were ordered`;
}
