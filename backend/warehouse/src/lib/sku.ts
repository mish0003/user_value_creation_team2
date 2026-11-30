// Business rule (WH-01, US-WH-02): a SKU is "SKU" + a 2-digit product number + a size letter + a colour letter.
// Example: SKU02LW = product 02 (mug), size L (large), colour W (white).
export const SKU_PATTERN = /^SKU\d{2}[A-Z][A-Z]$/;

export function isValidSku(sku: string): boolean {
  return SKU_PATTERN.test(sku);
}

// The message shown when a SKU has the wrong format
export const SKU_FORMAT_MESSAGE = 'sku must look like SKU02LW: SKU + 2-digit product number + size letter + colour letter';
