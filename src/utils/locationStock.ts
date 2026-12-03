import type { ConsumableItem, LocationStock, StockLocation } from '../types';

export function assignedProducts(products: ConsumableItem[], balances: LocationStock[], locations: StockLocation[], filter = 'all'): ConsumableItem[] {
  return locations.filter(location => filter === 'all' || location.id === filter)
    .flatMap(location => productsAtLocation(products, balances, location.id, true));
}

export function productsAtLocation(products: ConsumableItem[], balances: LocationStock[], locationId: string, assignedOnly = false): ConsumableItem[] {
  const selected = new Map(balances.filter(row => row.location_id === locationId).map(row => [row.product_id, row]));
  return products.filter(product => !assignedOnly || selected.get(product.id)?.is_assigned === true).map(product => {
    const stock = selected.get(product.id);
    return { ...product, stockLocationId: locationId, stockEnabled: stock?.stock_enabled ?? false,
      stockQuantity: stock?.stock_quantity ?? 0, stockMinimum: stock?.stock_minimum ?? 0 };
  });
}
