// Business rule from the web shop ERD:
// promised_delivery_date = order date + 5 working days (Monday to Friday; public holidays are not excluded).
// The customer's required_delivery_date may not be earlier than the promised date.
export const WORKING_DAYS_TO_DELIVER = 5;

// Turns a date into YYYY-MM-DD text (contracts.md, section 1). Uses UTC, so the result is the same on every computer.
export function toDateText(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function isWeekend(date: Date): boolean {
  const day = date.getUTCDay(); // 0 = Sunday, 6 = Saturday
  return day === 0 || day === 6;
}

// Counts 5 working days after the order date, e.g. an order on Friday 27-11-2026 is promised for Friday 04-12-2026
export function calculatePromisedDeliveryDate(orderDate: Date): string {
  const date = new Date(Date.UTC(orderDate.getUTCFullYear(), orderDate.getUTCMonth(), orderDate.getUTCDate()));
  let workingDaysLeft = WORKING_DAYS_TO_DELIVER;

  while (workingDaysLeft > 0) {
    date.setUTCDate(date.getUTCDate() + 1);
    if (!isWeekend(date)) {
      workingDaysLeft--;
    }
  }

  return toDateText(date);
}

// YYYY-MM-DD texts sort like dates, so a text comparison is enough
export function isRequiredDateAllowed(requiredDeliveryDate: string, promisedDeliveryDate: string): boolean {
  return requiredDeliveryDate >= promisedDeliveryDate;
}
