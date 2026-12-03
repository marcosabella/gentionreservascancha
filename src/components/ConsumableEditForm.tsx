import { ActionButton, AccessContext } from '../config/AccessContext';
import { hasPermission } from '../config/permissions';
import { useInventory } from '../config/InventoryContext';
import React, { useContext, useState } from 'react';
import { Save, X, Package, Utensils, Coffee, Tag, Dumbbell, Gamepad2, Shirt, Zap, Droplets, Apple, Sandwich, Pizza, Cookie, Wine, Beer, Gift, Wrench, Shield, Heart, Settings } from 'lucide-react';
import { ConsumableItem, ConsumableCategory } from '../types';
import { formatCurrency } from '../utils/timeSlots';
import { getCategoryColor } from '../data/categories';
import CategoryManagementModal from './CategoryManagementModal';

interface ConsumableEditFormProps {
  consumable?: ConsumableItem;
  categories: ConsumableCategory[];
  onSave: (consumable: Omit<ConsumableItem, 'id'> & { id?: string }) => void | Promise<void>;
  onCategoriesUpdate: (categories: ConsumableCategory[]) => void;
  onCancel: () => void;
}

const ConsumableEditForm: React.FC<ConsumableEditFormProps> = ({ 
  consumable, 
  categories, 
  onSave, 
  onCategoriesUpdate, 
  onCancel 
}) => {
  const user = useContext(AccessContext);
  const inventory = useInventory();
  const [stockLocationId,setStockLocationId] = useState(consumable?.stockLocationId || inventory.activeLocationId);
  const locationStock = inventory.balances.find(row=>row.product_id===consumable?.id && row.location_id===stockLocationId);
  const sourceStockEnabled = inventory.available ? (locationStock?.stock_enabled ?? false) : (consumable?.stockEnabled ?? false);
  const sourceStockMinimum = inventory.available ? (locationStock?.stock_minimum ?? 0) : (consumable?.stockMinimum ?? 0);
  const sourceStockQuantity = inventory.available ? (locationStock?.stock_quantity ?? 0) : (consumable?.stockQuantity ?? 0);
  const canManageStock = hasPermission(user, 'products.stock');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [formData, setFormData] = useState({
    name: consumable?.name || '',
    description: consumable?.description || '',
    price: consumable?.price || 0,
    category: consumable?.category || 'other',
    available: consumable?.available ?? true,
    icon: consumable?.icon || 'Package',
    stockEnabled: sourceStockEnabled,
    stockMinimum: sourceStockMinimum,
    initialStock: ''
  });
  const [showCategoryManagement, setShowCategoryManagement] = useState(false);

  const iconOptions = [
    { name: 'Package', icon: Package, label: 'Paquete' },
    { name: 'Utensils', icon: Utensils, label: 'Cubiertos' },
    { name: 'Coffee', icon: Coffee, label: 'Café' },
    { name: 'Tag', icon: Tag, label: 'Etiqueta' },
    { name: 'Dumbbell', icon: Dumbbell, label: 'Pesas' },
    { name: 'Gamepad2', icon: Gamepad2, label: 'Juego' },
    { name: 'Shirt', icon: Shirt, label: 'Ropa' },
    { name: 'Zap', icon: Zap, label: 'Energía' },
    { name: 'Droplets', icon: Droplets, label: 'Agua' },
    { name: 'Apple', icon: Apple, label: 'Fruta' },
    { name: 'Sandwich', icon: Sandwich, label: 'Sandwich' },
    { name: 'Pizza', icon: Pizza, label: 'Pizza' },
    { name: 'Cookie', icon: Cookie, label: 'Snack' },
    { name: 'Wine', icon: Wine, label: 'Copa' },
    { name: 'Beer', icon: Beer, label: 'Cerveza' },
    { name: 'Gift', icon: Gift, label: 'Regalo' },
    { name: 'Wrench', icon: Wrench, label: 'Herramienta' },
    { name: 'Shield', icon: Shield, label: 'Protección' },
    { name: 'Heart', icon: Heart, label: 'Saludable' }
  ];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    if (inventory.available && !inventory.locations.some(location=>location.id===stockLocationId)) {
      setError('Seleccioná la sede a la que corresponde este stock.');return;
    }
    
    const consumableData = {
      ...formData,
      ...(inventory.available ? {stockLocationId} : {}),
      ...(inventory.available && consumable?.stockLocationId ? {previousStockLocationId: consumable.stockLocationId} : {}),
      initialStock: formData.stockEnabled && !sourceStockEnabled ? Number(formData.initialStock) : undefined,
      id: consumable?.id
    };
    
    try { setSaving(true); setError(''); await onSave(consumableData); }
    catch (err) { setError(err instanceof Error ? err.message : String((err as { message?: string })?.message || 'No se pudo guardar el producto')); }
    finally { setSaving(false); }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    const { name, value, type } = e.target;
    setFormData(prev => ({
      ...prev,
      [name]: name === 'initialStock' ? value : type === 'number' ? Number(value) :
               type === 'checkbox' ? (e.target as HTMLInputElement).checked : 
               value
    }));
  };


  const handleCategoryChange = (newCategory: string) => {
    const categoryOption = categories.find(cat => cat.name === newCategory);
    setFormData(prev => ({
      ...prev,
      category: newCategory,
      icon: categoryOption?.defaultIcon || 'Package'
    }));
  };

  const getIconComponent = (iconName: string) => {
    const iconData = iconOptions.find(icon => icon.name === iconName);
    return iconData ? iconData.icon : Package;
  };

  const getCurrentCategoryIcons = () => {
    return iconOptions;
  };

  const getCurrentCategory = () => {
    return categories.find(cat => cat.name === formData.category);
  };

  const handleCategoriesUpdate = (updatedCategories: ConsumableCategory[]) => {
    onCategoriesUpdate(updatedCategories);
    setShowCategoryManagement(false);
  };

  return (
    <>
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50">
      <div className="bg-white rounded-xl shadow-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto">
        <div className="p-6">
          <div className="flex items-center justify-between mb-6">
            <h2 className="text-2xl font-bold text-gray-900">
              {consumable ? 'Editar Consumible' : 'Nuevo Consumible'}
            </h2>
            <button
              type="button"
              onClick={onCancel}
              className="text-gray-400 hover:text-gray-600 transition-colors"
            >
              <X className="w-6 h-6" />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-6">
            {inventory.available && <div className="space-y-2 rounded-lg bg-gray-50 p-3">
              <label className="block text-sm font-semibold text-gray-800">Sede del producto
                <select aria-label="Sede del producto" value={stockLocationId} disabled={saving || (user?.role!=='admin' && inventory.locations.length<=1)} onChange={event=>{
                  if ((formData.initialStock.trim() || formData.stockEnabled!==sourceStockEnabled || formData.stockMinimum!==sourceStockMinimum) && !confirm('Cambiar de sede descartará la configuración de stock que todavía no guardaste. ¿Continuar?')) return;
                  const id=event.target.value;
                  const stock=inventory.balances.find(row=>row.product_id===consumable?.id && row.location_id===id);
                  setStockLocationId(id);inventory.setActiveLocationId(id);
                  setFormData(previous=>({...previous,stockEnabled:stock?.stock_enabled??false,stockMinimum:stock?.stock_minimum??0,initialStock:''}));
                  setError('');
                }} className="mt-1 block w-full rounded-lg border border-gray-300 bg-white p-3">
                  <option value="" disabled>Seleccionar sede</option>{inventory.locations.map(location=><option key={location.id} value={location.id}>{location.name}</option>)}
                </select>
              </label>
              <p className="text-xs text-gray-600">El producto queda asignado a esta sede. Cambiarla modifica su asignaci?n; las existencias no se trasladan autom?ticamente.</p>
            </div>}
            {/* Name */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Nombre del Producto
              </label>
              <input
                type="text"
                name="name"
                value={formData.name}
                onChange={handleChange}
                required
                className="w-full px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-green-500 focus:border-green-500 transition-colors"
                placeholder="Ej: Pelotas de Padel (x3)"
              />
            </div>

            {/* Description */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Descripción
              </label>
              <textarea
                name="description"
                value={formData.description}
                onChange={handleChange}
                required
                rows={3}
                className="w-full px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-green-500 focus:border-green-500 transition-colors resize-none"
                placeholder="Describe el producto o servicio"
              />
            </div>

            {/* Category */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <label className="block text-sm font-medium text-gray-700">
                  Categoría
                </label>
                <ActionButton permission="products.categories"
                  type="button"
                  onClick={() => setShowCategoryManagement(true)}
                  className="flex items-center space-x-1 text-sm text-blue-600 hover:text-blue-700 transition-colors"
                >
                  <Settings className="w-4 h-4" />
                  <span>Gestionar</span>
                </ActionButton>
              </div>
              <div className="flex gap-2">
                <select
                  name="category"
                  value={formData.category}
                  onChange={(e) => handleCategoryChange(e.target.value)}
                  required
                  className="flex-1 px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-green-500 focus:border-green-500 transition-colors"
                >
                  {categories.map(category => (
                    <option key={category.id} value={category.name}>
                      {category.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Icon Selection */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Icono
              </label>
              <div className="grid grid-cols-4 md:grid-cols-7 gap-3">
                {getCurrentCategoryIcons().map(iconOption => {
                  const IconComponent = iconOption.icon;
                  const isSelected = formData.icon === iconOption.name;
                  
                  return (
                    <button
                      key={iconOption.name}
                      type="button"
                      onClick={() => setFormData(prev => ({ ...prev, icon: iconOption.name }))}
                      className={`p-3 rounded-lg border-2 transition-all hover:scale-105 ${
                        isSelected
                          ? 'border-green-500 bg-green-50 shadow-md'
                          : 'border-gray-200 hover:border-gray-300 hover:bg-gray-50'
                      }`}
                      title={iconOption.label}
                    >
                      <IconComponent className={`w-6 h-6 mx-auto ${
                        isSelected ? 'text-green-600' : 'text-gray-600'
                      }`} />
                      <p className={`text-xs mt-1 ${
                        isSelected ? 'text-green-700 font-medium' : 'text-gray-500'
                      }`}>
                        {iconOption.label}
                      </p>
                    </button>
                  );
                })}
              </div>
              <p className="text-xs text-gray-500 mt-2">
                Los iconos disponibles cambian según la categoría seleccionada
              </p>
            </div>

            {/* Price */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Precio
              </label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-500">$</span>
                <input
                  type="number"
                  name="price"
                  value={formData.price}
                  onChange={handleChange}
                  required
                  min="0"
                  step="50"
                  className="w-full pl-8 pr-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-green-500 focus:border-green-500 transition-colors"
                  placeholder="300"
                />
              </div>
              {formData.price > 0 && (
                <p className="text-sm text-gray-600 mt-1">
                  Precio: {formatCurrency(formData.price)}
                </p>
              )}
            </div>

            <div className="rounded-lg border border-gray-200 p-4 space-y-3">
              <label className="block text-sm font-medium text-gray-700">
                Controlar stock
                <select name="stockEnabled" value={String(formData.stockEnabled)} disabled={!canManageStock || saving}
                  onChange={e => setFormData(prev => ({ ...prev, stockEnabled: e.target.value === 'true' }))}
                  className="mt-1 block w-full rounded-lg border border-gray-300 p-3">
                  <option value="false">NO — vender sin control de existencias</option>
                  <option value="true">SÍ — controlar existencias</option>
                </select>
              </label>
              <p className="text-xs text-gray-500">El control comienza al activarlo. Las ventas anteriores no descuentan el conteo inicial.</p>
              {formData.stockEnabled && <>
                {!sourceStockEnabled ? <label className="block text-sm text-gray-700">Conteo inicial de unidades
                  <input type="number" name="initialStock" required min="0" step="1" value={formData.initialStock} onChange={handleChange}
                    className="mt-1 block w-full rounded-lg border border-gray-300 p-3" />
                </label> : <p className="text-sm">Stock actual: <strong>{sourceStockQuantity}</strong> unidades. Usá «Stock» para registrar entradas o ajustes.</p>}
                <label className="block text-sm text-gray-700">Stock mínimo para alertas
                  <input type="number" name="stockMinimum" required min="0" step="1" disabled={!canManageStock} value={formData.stockMinimum} onChange={handleChange}
                    className="mt-1 block w-full rounded-lg border border-gray-300 p-3" />
                </label>
              </>}
            </div>
            {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
            {/* Available */}
            <div>
              <label className="flex items-center space-x-3">
                <input
                  type="checkbox"
                  name="available"
                  checked={formData.available}
                  onChange={handleChange}
                  className="rounded border-gray-300 text-green-600 focus:ring-green-500"
                />
                <span className="text-sm font-medium text-gray-700">
                  Disponible para reservas
                </span>
              </label>
              <p className="text-xs text-gray-500 mt-1">
                Los productos no disponibles no aparecerán en el formulario de reservas
              </p>
            </div>

            {/* Preview */}
            {formData.name && (
              <div className="bg-gray-50 p-4 rounded-lg">
                <h4 className="text-sm font-medium text-gray-700 mb-3">Vista Previa</h4>
                <div className="flex items-center space-x-3">
                  <div className={`w-12 h-12 rounded-lg flex items-center justify-center ${
                    getCurrentCategory() ? getCategoryColor(getCurrentCategory()!.color) : 'bg-gray-100'
                  }`}>
                    {React.createElement(getIconComponent(formData.icon), {
                      className: "w-6 h-6"
                    })}
                  </div>
                  <div>
                    <h5 className="font-medium text-gray-900">{formData.name}</h5>
                    <p className="text-sm text-gray-600">{formData.description}</p>
                    <p className="text-lg font-bold text-green-600">
                      {formatCurrency(formData.price)}
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* Submit Buttons */}
            {saving && <p role="status" className="text-sm text-gray-600">Guardando producto…</p>}
            <div className="flex space-x-3 pt-4">
              <button
                type="button"
                onClick={onCancel}
                className="flex-1 px-6 py-3 border border-gray-300 rounded-lg font-medium text-gray-700 hover:bg-gray-50 transition-colors"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving}
                className="flex-1 px-6 py-3 bg-green-600 text-white rounded-lg font-medium hover:bg-green-700 transition-colors flex items-center justify-center space-x-2"
              >
                <Save className="w-5 h-5" />
                <span>{consumable ? 'Guardar Cambios' : 'Crear Consumible'}</span>
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>

    {/* Category Management Modal */}
    {showCategoryManagement && (
      <CategoryManagementModal
        categories={categories}
        onSave={handleCategoriesUpdate}
        onClose={() => setShowCategoryManagement(false)}
      />
    )}
    </>
  );
};

export default ConsumableEditForm;
