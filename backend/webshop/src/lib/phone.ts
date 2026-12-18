// A phone number as a customer types it: digits, with an optional + in front and spaces, dashes or brackets.
// It must have 8 to 15 digits (15 is the international maximum), e.g. "+31 6 12345678" or "0118-489000".
export function isPhoneNumber(value: string): boolean {
  const digits = value.replace(/\D/g, '').length;
  return /^\+?[\d\s()-]+$/.test(value) && digits >= 8 && digits <= 15;
}
