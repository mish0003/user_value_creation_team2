// Printing's own number for a print job, e.g. id 4 -> PRN-000004 (demo feedback, 30 November).
// The customer's order_number stays the general order ID; this number is only for printing,
// like DHL's shipment numbers (SHP-000304).
export function toPrintNumber(printJobId: number): string {
  return `PRN-${String(printJobId).padStart(6, '0')}`;
}
