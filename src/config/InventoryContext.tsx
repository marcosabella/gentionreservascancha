import { createContext, useContext, useMemo } from 'react';
import type { ConsumableItem, LocationStock, StockLocation } from '../types';
import { productsAtLocation } from '../utils/locationStock';

export const InventoryContext = createContext<{
  available: boolean; locations: StockLocation[]; balances: LocationStock[];
  activeLocationId: string; setActiveLocationId: (id: string) => void;
}>({ available: false, locations: [], balances: [], activeLocationId: '', setActiveLocationId: () => {} });
export const useInventory = () => useContext(InventoryContext);
export function useLocationProducts(products: ConsumableItem[], locationId?: string) {
  const inventory = useInventory();
  return useMemo(() => inventory.available && locationId ? productsAtLocation(products, inventory.balances, locationId) : products,
    [products, inventory.available, inventory.balances, locationId]);
}
