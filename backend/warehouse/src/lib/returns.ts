// Rules for a returned product (WH-11, US-WH-11).

// The two choices for a returned product
export const RETURN_CONDITIONS = ['SELLABLE', 'WRITTEN_OFF'] as const;

export type ReturnCondition = (typeof RETURN_CONDITIONS)[number];

// Only a line that left the warehouse (picked: sent to print) can come back
export function canBeReturned(reservationStatus: string): boolean {
  return reservationStatus === 'picked';
}

// How many of a shipped line can still come back: shipped minus what was already returned (never below 0)
export function returnableQuantity(shippedQuantity: number, alreadyReturned: number): number {
  return Math.max(shippedQuantity - alreadyReturned, 0);
}

// Only a sellable product goes back on the shelf, so only it raises the stock on hand (and the available stock)
export function stockChangeForReturn(condition: ReturnCondition, quantity: number): number {
  return condition === 'SELLABLE' ? quantity : 0;
}

// The error message when more comes back than can still be returned
export function tooManyReturnedMessage(orderNumber: string, lineNumber: number, sku: string, returnable: number): string {
  return `Line ${lineNumber} of ${orderNumber} (${sku}): only ${returnable} can still be returned`;
}
