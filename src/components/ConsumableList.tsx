import { ActionButton, AccessContext } from '../config/AccessContext';
import React, { useContext, useState } from 'react';
import Pagination from './Pagination';
import { usePagination } from '../hooks/usePagination';
import { ShoppingCart, Edit, Trash2, Plus, Package, Utensils, Coffee, Tag, Dumbbell, Gamepad2, Shirt, Zap, Droplets, Apple, Sandwich, Pizza, Cookie, Wine, Beer, Gift, Wrench, Shield, Heart, Search, Calendar, Printer, FileDown } from 'lucide-react';
import { Booking, ConsumableItem, ConsumableCategory, Sale } from '../types';
import { useInventory } from '../config/InventoryContext';
import { formatCurrency } from '../utils/timeSlots';
import { getCategoryColor } from '../data/categories';
import CategoryManagementModal from './CategoryManagementModal';
import StockModal from './StockModal';
import { assignedProducts } from '../utils/locationStock';
import { complexLogo, complexName } from '../config/complex';
import { downloadProductPrices, groupProductPrices, printProductPrices } from '../utils/productPriceReport';

interface ConsumableListProps {
  consumables: ConsumableItem[];
  categories: ConsumableCategory[];
  sales: Sale[];
  bookings: Booking[];
  onEditConsumable: (consumable: ConsumableItem) => void;
  onDeleteConsumable: (consumableId: string) => void;
  onAddConsumable: () => void;
  onCategoriesUpdate?: (categories: ConsumableCategory[]) => void;
  onStockChanged: () => Promise<void>;
}

const iconMap = {
  Package, Utensils, Coffee, Tag, Dumbbell, Gamepad2, Shirt, Zap, 
  Droplets, Apple, Sandwich, Pizza, Cookie, Wine, Beer, Gift, 
  Wrench, Shield, Heart
};

const ConsumableList: React.FC<ConsumableListProps> = ({ 
  consumables: catalog,
  categories,
  sales,
  bookings,
  onEditConsumable, 
  onDeleteConsumable, 
  onAddConsumable,
  onCategoriesUpdate,
  onStockChanged
}) => {
  const inventory = useInventory();
  const user = useContext(AccessContext);
  const [locationFilter, setLocationFilter] = useState('all');
  const unassigned = inventory.available && user?.role === 'admin'
    ? catalog.filter(product => !inventory.balances.some(row => row.product_id === product.id && row.is_assigned))
      .map(product => ({...product, stockLocationId: undefined, stockEnabled: false, stockQuantity: 0, stockMinimum: 0}))
    : [];
  const consumables = inventory.available
    ? [...assignedProducts(catalog, inventory.balances, inventory.locations, locationFilter), ...(locationFilter === 'all' ? unassigned : [])]
    : catalog;
  const [searchTerm, setSearchTerm] = useState('');
  const [showCategories, setShowCategories] = useState(false);
  const [stockProductId, setStockProductId] = useState<string | null>(null);
  const stockProduct = consumables.find(product => product.id === stockProductId && (!inventory.available || product.stockLocationId === inventory.activeLocationId));
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [exporting, setExporting] = useState(false);
  const [reportError, setReportError] = useState('');

  const getCategoryIcon = (categoryName: string) => {
    const category = categories.find(cat => cat.name === categoryName);
    if (category?.defaultIcon && iconMap[category.defaultIcon as keyof typeof iconMap]) {
      return iconMap[category.defaultIcon as keyof typeof iconMap];
    }
    return Package;
  };

  const getConsumableIcon = (consumable: ConsumableItem) => {
    if (consumable.icon && iconMap[consumable.icon as keyof typeof iconMap]) {
      return iconMap[consumable.icon as keyof typeof iconMap];
    }
    return getCategoryIcon(consumable.category);
  };

  const getCategoryLabel = (category: string) => {
    const categoryData = categories.find(cat => cat.name === category);
    return categoryData?.label || 'Sin categoría';
  };

  const getConsumableCategoryColor = (categoryName: string) => {
    const category = categories.find(cat => cat.name === categoryName);
    return category ? getCategoryColor(category.color) : 'bg-gray-100 text-gray-800';
  };

  // Agrupar estadísticas por categorías dinámicas
  const categoryStats = categories.map(category => ({
    ...category,
    count: consumables.filter(c => c.category === category.name).length
  }));

  const normalizedSearch = searchTerm.trim().toLocaleLowerCase('es');
  const filteredConsumables = consumables.filter(consumable =>
    !normalizedSearch ||
    consumable.description.toLocaleLowerCase('es').includes(normalizedSearch) ||
    consumable.name.toLocaleLowerCase('es').includes(normalizedSearch)
  );

  const { paginatedItems, pagination } = usePagination(
    filteredConsumables, JSON.stringify([searchTerm, dateFrom, dateTo, locationFilter])
  );
  const reportOptions = {
    brand: { name: complexName, logo: complexLogo },
    scope: inventory.available ? (locationFilter === 'all'
      ? `Sedes autorizadas: ${inventory.locations.map(location => location.name).join(', ')}`
      : `Sede: ${inventory.locations.find(location => location.id === locationFilter)?.name ?? ''}`) : undefined,
  };
  const exportPrices = async (pdf: boolean) => {
    if(exporting) return;
    setReportError('');
    const groups = groupProductPrices(filteredConsumables, categories);
    try {
      setExporting(true);
      if(pdf) await downloadProductPrices(groups, reportOptions);
      else await printProductPrices(groups, reportOptions);
    } catch(error) { setReportError(error instanceof Error ? error.message : 'No se pudo generar el listado.'); }
    finally { setExporting(false); }
  };

  const isDateInRange = (date: string) =>
    (!dateFrom || date >= dateFrom) && (!dateTo || date <= dateTo);

  const completedBookings = bookings.filter(booking =>
    booking.status === 'completed' && isDateInRange(booking.date)
  );

  const matchesBookingConsumption = (
    consumption: Booking['consumptions'][number],
    consumable: ConsumableItem
  ) => {
    if (consumption.consumableId) {
      return consumption.consumableId === consumable.id ||
        consumption.consumableId.startsWith(`${consumable.id}-`);
    }

    // Compatibilidad con consumos creados antes de guardar consumableId por separado.
    return consumption.id.startsWith(`${consumable.id}-`) ||
      consumption.name.trim().toLocaleLowerCase('es') === consumable.name.trim().toLocaleLowerCase('es');
  };

  const soldQuantityByConsumable = new Map<string, number>();
  const soldKey = (id: string, locationId?: string) => inventory.available ? `${id}:${locationId}` : id;

  sales
    .filter(sale => sale.type === 'direct' && isDateInRange(sale.date))
    .forEach(sale => sale.items.forEach(item => {
      soldQuantityByConsumable.set(
        soldKey(item.consumableId, sale.stockLocationId),
        (soldQuantityByConsumable.get(soldKey(item.consumableId, sale.stockLocationId)) || 0) + item.quantity
      );
    }));

  completedBookings.forEach(booking => booking.consumptions.forEach(consumption => {
    const consumable = consumables.find(item => matchesBookingConsumption(consumption, item) && (!inventory.available || item.stockLocationId === booking.stockLocationId));
    if (consumable) {
      soldQuantityByConsumable.set(
        soldKey(consumable.id, booking.stockLocationId),
        (soldQuantityByConsumable.get(soldKey(consumable.id, consumable.stockLocationId)) || 0) + consumption.quantity
      );
    }
  }));

  const totalUnitsSold = consumables.reduce(
    (total, consumable) => total + (soldQuantityByConsumable.get(soldKey(consumable.id, consumable.stockLocationId)) || 0),
    0
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-gray-900">Productos y precios</h2>
          <p className="text-gray-600">Administra productos y servicios adicionales</p>
        </div>
        <div className="flex flex-wrap gap-2">
        {onCategoriesUpdate && <ActionButton permission="products.categories" onClick={() => setShowCategories(true)} className="rounded-lg border border-gray-300 px-4 py-3 text-sm font-medium text-gray-700 hover:bg-gray-50">Categorías</ActionButton>}
        <button disabled={exporting || filteredConsumables.length === 0} onClick={() => void exportPrices(false)} className="inline-flex items-center gap-2 rounded-lg border border-gray-300 px-4 py-3 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"><Printer className="h-4 w-4" />Imprimir</button>
        <button disabled={exporting || filteredConsumables.length === 0} onClick={() => void exportPrices(true)} className="inline-flex items-center gap-2 rounded-lg border border-gray-300 px-4 py-3 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"><FileDown className="h-4 w-4" />{exporting ? 'Generando PDF...' : 'Exportar a PDF'}</button>
        <ActionButton permission="products.create"
          onClick={onAddConsumable}
          className="flex items-center space-x-2 bg-green-600 text-white px-6 py-3 rounded-lg font-medium hover:bg-green-700 transition-colors"
        >
          <Plus className="w-5 h-5" />
          <span>Nuevo producto</span>
        </ActionButton>
        </div>
      </div>

      {reportError && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{reportError}</p>}
      {inventory.available && <label className="block max-w-sm text-sm font-medium text-gray-800">Stock de la sede
        <select aria-label="Stock de la sede" value={locationFilter} onChange={event=>{setLocationFilter(event.target.value); if(event.target.value !== 'all') inventory.setActiveLocationId(event.target.value);}} className="mt-1 block w-full rounded-lg border border-gray-300 bg-white p-3">
          <option value="all">Todos</option>
          {inventory.locations.map(location=><option key={location.id} value={location.id}>{location.name}</option>)}
        </select>
      </label>}
      {unassigned.length > 0 && <p role="status" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
        Hay productos pendientes de asignar. En «Todos» aparecen como «Sin asignar»; editá cada producto para indicar su sede.
      </p>}
      {/* Stats */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        {categoryStats.slice(0, 3).map(category => (
          <div key={category.id} className="bg-white p-4 rounded-lg border border-gray-200">
            <div className="flex items-center space-x-3">
              <div className={`w-10 h-10 rounded-lg flex items-center justify-center ${getCategoryColor(category.color)}`}>
                {React.createElement(iconMap[category.defaultIcon as keyof typeof iconMap] || Package, { className: "w-5 h-5" })}
              </div>
              <div>
                <p className="text-sm text-gray-600">{category.label}</p>
                <p className="text-xl font-bold text-gray-900">{category.count}</p>
              </div>
            </div>
          </div>
        ))}
        
        <div className="bg-white p-4 rounded-lg border border-gray-200">
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 bg-green-100 rounded-lg flex items-center justify-center">
              <ShoppingCart className="w-5 h-5 text-green-600" />
            </div>
            <div>
              <p className="text-sm text-gray-600">Total</p>
              <p className="text-xl font-bold text-gray-900">{consumables.length}</p>
            </div>
          </div>
        </div>
      </div>

      {/* Filtros de productos e histórico de ventas */}
      <div className="bg-white rounded-xl border border-gray-200 p-4 space-y-4">
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <label className="text-sm text-gray-600">
            <span className="block mb-1">Producto</span>
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 w-5 h-5" />
              <input
                type="text"
                placeholder="Buscar por descripción o nombre..."
                value={searchTerm}
                onChange={(event) => setSearchTerm(event.target.value)}
                className="w-full pl-10 pr-4 py-2.5 border border-gray-300 rounded-lg focus:ring-2 focus:ring-green-500 focus:border-green-500"
              />
            </div>
          </label>
          <label className="text-sm text-gray-600">
            <span className="block mb-1">Ventas desde</span>
            <input
              type="date"
              value={dateFrom}
              max={dateTo || undefined}
              onChange={(event) => setDateFrom(event.target.value)}
              className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:ring-2 focus:ring-green-500 focus:border-green-500"
            />
          </label>
          <label className="text-sm text-gray-600">
            <span className="block mb-1">Ventas hasta</span>
            <input
              type="date"
              value={dateTo}
              min={dateFrom || undefined}
              onChange={(event) => setDateTo(event.target.value)}
              className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:ring-2 focus:ring-green-500 focus:border-green-500"
            />
          </label>
        </div>
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-sm">
          <div className="flex items-center text-gray-600">
            <Calendar className="w-4 h-4 mr-2" />
            <span>{dateFrom || dateTo ? 'Histórico para el período seleccionado' : 'Histórico completo'}</span>
          </div>
          <div className="font-semibold text-green-700">
            Unidades vendidas: {totalUnitsSold}
          </div>
        </div>
      </div>

      {/* Consumables Table */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                  Producto
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                  Categoría
                </th>
                <th className="px-6 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wider">
                  Precio
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                  Estado
                </th>
                <th className="px-6 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wider">
                  Stock
                </th>
                {inventory.available && <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                  Sede del stock
                </th>}
                <th className="px-6 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wider">
                  Cantidad vendida
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                  Acciones
                </th>
              </tr>
            </thead>
            <tbody className="bg-white divide-y divide-gray-200">
              {paginatedItems.map(consumable => (
                <tr key={`${consumable.id}:${consumable.stockLocationId}`} className="hover:bg-gray-50">
                  <td className="px-6 py-4 whitespace-nowrap">
                    <div className="flex items-center">
                      <div className={`w-10 h-10 rounded-lg flex items-center justify-center ${getConsumableCategoryColor(consumable.category)}`}>
                        {React.createElement(getConsumableIcon(consumable), { className: "w-5 h-5" })}
                      </div>
                      <div className="ml-4">
                        <div className="text-sm font-medium text-gray-900">{consumable.name}</div>
                        <div className="text-sm text-gray-500">{consumable.description}</div>
                      </div>
                    </div>
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap">
                    <span className={`inline-flex px-2 py-1 text-xs font-semibold rounded-full ${getConsumableCategoryColor(consumable.category)}`}>
                      {getCategoryLabel(consumable.category)}
                    </span>
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-right tabular-nums">
                    <div className="text-lg font-bold text-green-600">
                      {formatCurrency(consumable.price)}
                    </div>
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap">
                    <div className="flex items-center">
                      <div className={`w-3 h-3 rounded-full mr-2 ${consumable.available ? 'bg-green-400' : 'bg-red-400'}`}></div>
                      <span className={`text-sm font-medium ${consumable.available ? 'text-green-700' : 'text-red-700'}`}>
                        {consumable.available ? 'Disponible' : 'No disponible'}
                      </span>
                    </div>
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-right tabular-nums">
                    <div className="text-lg font-bold text-gray-900">
                      {!consumable.stockEnabled ? <span className="text-sm text-gray-500">Sin control</span> : <span className={(consumable.stockQuantity ?? 0) === 0 ? 'text-red-700' : (consumable.stockQuantity ?? 0) <= (consumable.stockMinimum ?? 0) ? 'text-amber-700' : 'text-green-700'}>{consumable.stockQuantity ?? 0}</span>}
                    </div>
                    {consumable.stockEnabled && <div className="text-xs text-gray-500">{(consumable.stockQuantity ?? 0) === 0 ? 'Sin stock' : (consumable.stockQuantity ?? 0) <= (consumable.stockMinimum ?? 0) ? 'Stock bajo' : 'Disponible'} · Mínimo {consumable.stockMinimum ?? 0}</div>}
                  </td>
                  {inventory.available && <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-gray-900">
                    {inventory.locations.find(location => location.id === consumable.stockLocationId)?.name ?? 'Sin asignar'}
                  </td>}
                  <td className="px-6 py-4 whitespace-nowrap text-right tabular-nums">
                    <div className="text-lg font-bold text-gray-900">
                      {soldQuantityByConsumable.get(soldKey(consumable.id, consumable.stockLocationId)) || 0}
                    </div>
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-sm font-medium space-x-2">
                    <button disabled={inventory.available && !consumable.stockLocationId} onClick={() => { if(consumable.stockLocationId) inventory.setActiveLocationId(consumable.stockLocationId); setStockProductId(consumable.id); }} className="inline-flex items-center px-2 py-1 border border-gray-300 rounded hover:bg-gray-50" title={`Stock e historial de ${consumable.name}`}><Package className="w-4 h-4 mr-1" />Stock</button>
                    <ActionButton permission="products.edit"
                      onClick={() => onEditConsumable(consumable)}
                      className="inline-flex items-center px-2 py-1 bg-blue-600 text-white rounded hover:bg-blue-700 transition-colors"
                      title="Editar consumible"
                    >
                      <Edit className="w-4 h-4" />
                    </ActionButton>
                    <ActionButton permission="products.delete"
                      onClick={() => onDeleteConsumable(consumable.id)}
                      className="inline-flex items-center px-2 py-1 bg-red-600 text-white rounded hover:bg-red-700 transition-colors"
                      title="Eliminar consumible"
                    >
                      <Trash2 className="w-4 h-4" />
                    </ActionButton>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <Pagination {...pagination} />

        {filteredConsumables.length === 0 && (
          <div className="text-center py-12">
            <ShoppingCart className="w-12 h-12 text-gray-400 mx-auto mb-4" />
            <h3 className="text-lg font-medium text-gray-900 mb-2">
              {searchTerm ? 'No se encontraron consumibles' : 'No hay consumibles registrados'}
            </h3>
            <p className="text-gray-600">
              {searchTerm ? 'Probá con otra descripción o nombre' : 'Comienza agregando tu primer consumible'}
            </p>
          </div>
        )}
      </div>

      {/* Info Section */}
      <div className="bg-blue-50 p-6 rounded-xl">
        <h3 className="text-lg font-semibold text-blue-900 mb-2">Información del Sistema</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm text-blue-700">
          <div>
            <p><strong>Productos disponibles:</strong> {consumables.filter(c => c.available).length}</p>
            <p><strong>Productos inactivos:</strong> {consumables.filter(c => !c.available).length}</p>
          </div>
          <div>
            <p><strong>Precio promedio:</strong> {formatCurrency(consumables.reduce((sum, c) => sum + c.price, 0) / consumables.length || 0)}</p>
            <p><strong>Total de productos:</strong> {consumables.length}</p>
          </div>
        </div>
      </div>
      {showCategories && onCategoriesUpdate && <CategoryManagementModal categories={categories} onSave={onCategoriesUpdate} onClose={() => setShowCategories(false)} />}
      {stockProduct && <StockModal key={`${stockProduct.id}:${stockProduct.stockLocationId}`} product={stockProduct} onClose={() => setStockProductId(null)} onChanged={onStockChanged} />}
    </div>
  );
};

export default ConsumableList;
