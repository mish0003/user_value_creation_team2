// BR3: the weight for the DHL booking is a fixed value per product type
// (agreed in the review of PR #17: "mug = 0.8 kg").
export const WEIGHT_KG_BY_PRODUCT_TYPE: Record<string, number> = {
  Mug: 0.8,
};

// Used for a product type that is not in the list yet, so a booking never fails only because of the weight.
// To be confirmed with the client when more product types are added.
export const DEFAULT_WEIGHT_KG = 1.0;

export function getWeightKg(productType: string): number {
  return WEIGHT_KG_BY_PRODUCT_TYPE[productType] ?? DEFAULT_WEIGHT_KG;
}
