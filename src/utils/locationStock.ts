import type { ConsumableItem, LocationStock } from '../types';

export function productsAtLocation(products: ConsumableItem[], balances: LocationStock[], locationId: string): ConsumableItem[] {
  const selected = new Map(balances.filter(row => row.location_id === locationId).map(row => [row.product_id, row]));
  return products.map(product => {
    const stock = selected.get(product.id);
    return { ...product, stockLocationId: locationId, stockEnabled: stock?.stock_enabled ?? false,
      stockQuantity: stock?.stock_quantity ?? 0, stockMinimum: stock?.stock_minimum ?? 0 };
  });
}
