import { supabase } from '../lib/supabase';
import type { ConsumableItem, StockMovement } from '../types';

export const stockService = {
  async configure(product: ConsumableItem, enabled: boolean, minimum: number, initialStock?: number) {
    // Fetch current commercial fields so configuring stock cannot overwrite a
    // price/name changed since this window was opened.
    const response = product.stockLocationId ? await supabase.rpc('inventory_catalog') : await supabase.from('consumables').select('*').eq('id', product.id).single();
    const { error } = response;
    if (error) throw error;
    const data = product.stockLocationId ? response.data.find((row: {id:string})=>row.id===product.id) : response.data;
    if (!data) throw new Error('El producto ya no existe');
    let current = data;
    if (product.stockLocationId) {
      const state = await supabase.from('product_location_stock').select('*').eq('product_id',product.id).eq('location_id',product.stockLocationId).maybeSingle();
      if (state.error) throw state.error;
      current = { ...data, stock_enabled: state.data?.stock_enabled ?? false };
    }
    if (Boolean(current.stock_enabled) !== Boolean(product.stockEnabled)) {
      throw new Error('El control de stock cambió desde que abriste esta ventana. Cerrala y volvé a abrirla para actualizar los datos.');
    }
    return stockService.saveProduct({ id: data.id, name: data.name, description: data.description,
      price: data.price, category: data.category, available: data.available, icon: data.icon,
      stockLocationId: product.stockLocationId,
      stockEnabled: enabled, stockMinimum: minimum, initialStock });
  },
  async saveProduct(product: Omit<ConsumableItem, 'id'> & { id?: string }): Promise<ConsumableItem> {
    const { data, error } = await supabase.rpc(product.stockLocationId ? 'inventory_save_product_at' : 'inventory_save_product', {
      target: product.id || null, payload: product, ...(product.stockLocationId ? {location: product.stockLocationId} : {}) });
    if (error) throw error;
    return { id: data.id, name: data.name, description: data.description, price: data.price,
      stockLocationId: data.stock_location_id,
      category: data.category, available: data.available, icon: data.icon,
      stockEnabled: data.stock_enabled, stockQuantity: data.stock_quantity, stockMinimum: data.stock_minimum };
  },
  async movements(id: string, locationId?: string): Promise<StockMovement[]> {
    let query = supabase.from('stock_movements').select('*').eq('product_id', id);
    if (locationId) query = query.eq('location_id',locationId);
    const { data, error } = await query.order('created_at', { ascending: false }).order('id', { ascending: false }).limit(200);
    if (error) throw error;
    return (data || []) as StockMovement[];
  },
  async move(id: string, kind: string, quantity: number, reason: string, locationId?: string) {
    const { error } = await supabase.rpc(locationId ? 'inventory_move_at' : 'inventory_move', { target: id, movement_kind: kind, amount: quantity, explanation: reason, ...(locationId ? {location: locationId} : {}) });
    if (error) throw error;
  },
  async cancel(resource: 'sales' | 'bookings', target: string, returnStock: boolean) {
    const { error } = await supabase.rpc('inventory_cancel', { resource, target, return_stock: returnStock });
    if (error) throw error;
  }
};
