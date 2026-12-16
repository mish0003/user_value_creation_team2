// Business rule (WH-01, WH-13): only SKUs on the client's fixed product list are shown in the web shop
// and can be checked or reserved. Which SKUs are on the list is stored per product in the database
// (inventory.on_product_list), so the list can change without changing the code.
export function isOnProductList(product: { onProductList: boolean }): boolean {
  return product.onProductList;
}

// Keeps only the products on the fixed product list, in the same order
export function onlyProductList<T extends { onProductList: boolean }>(products: T[]): T[] {
  return products.filter(isOnProductList);
}
