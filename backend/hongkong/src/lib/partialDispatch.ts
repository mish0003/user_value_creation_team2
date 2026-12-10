import { AppError } from './errors.js';

// Business rules for the demo "dispatch fewer units than ordered" (US-HK-11), requirement HK-06:
// "The supplier can dispatch fewer units than ordered (partial dispatch)." Marked as a demo problem trigger.
//
// The purchase order is still sent in one shipment and is dispatched afterwards; the missing units do not follow
// in a second shipment. The control tower sees the shortfall in the dispatch notice (ordered_quantity), and the
// warehouse reorders through its normal low-stock flow.

// How many units of one purchase order line to ship, as the supplier entered it
export interface DispatchQuantity {
  lineNumber: number;
  quantity: number;
}

interface OrderedLine {
  id: number;
  lineNumber: number;
  sku: string;
  quantity: number;
}

function invalid(message: string, field: string): AppError {
  return new AppError(400, 'VALIDATION_ERROR', message, [{ field, message }]);
}

// The quantity to ship per purchase order line id. Without quantities every line ships in full (Dispatch button).
// A line that is not listed also ships in full. Every line ships at least 1 unit, because the dispatch notice to the
// control tower has no lines with 0 units (contracts.md, section 6: quantity is a positive integer).
export function resolveDispatchQuantities(lines: OrderedLine[], requested?: DispatchQuantity[]): Map<number, number> {
  const shipped = new Map(lines.map((line) => [line.id, line.quantity]));
  if (!requested) return shipped;

  const seen = new Set<number>();
  requested.forEach((item, index) => {
    const line = lines.find((candidate) => candidate.lineNumber === item.lineNumber);
    if (!line) {
      throw invalid(`Line ${item.lineNumber} is not on this purchase order`, `lines.${index}.line_number`);
    }
    if (seen.has(item.lineNumber)) {
      throw invalid(`Line ${item.lineNumber} is listed twice`, `lines.${index}.line_number`);
    }
    seen.add(item.lineNumber);
    if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > line.quantity) {
      throw invalid(`Line ${line.lineNumber} (${line.sku}): ship 1 to ${line.quantity} units`, `lines.${index}.quantity`);
    }
    shipped.set(line.id, item.quantity);
  });
  return shipped;
}
