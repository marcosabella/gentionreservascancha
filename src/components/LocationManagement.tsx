import { useContext, useState, type FormEvent } from 'react';
import { AccessContext } from '../config/AccessContext';
import { useInventory } from '../config/InventoryContext';
import { supabase } from '../lib/supabase';
import type { Court } from '../types';

export default function LocationManagement({ courts, onChanged }: {courts: Court[]; onChanged: () => Promise<void>}) {
  const user = useContext(AccessContext);
  const inventory = useInventory();
  const [name,setName] = useState('');
  const [editing,setEditing] = useState<string | null>(null);
  const [saving,setSaving] = useState(false);
  const [error,setError] = useState('');
  if (user?.role !== 'admin' || !inventory.available) return null;
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);setError('');
    try {
      const result=await supabase.rpc('stock_save_location',{target:editing,label:name});
      if(result.error)throw result.error;
      setName('');setEditing(null);
      await onChanged();
    } catch(err){setError(String((err as {message?:string})?.message || 'No se pudo guardar la sede'));}
    finally{setSaving(false);}
  };
  return <section aria-label="Administración de sedes" className="rounded-xl border border-gray-200 bg-white p-5 space-y-4">
    <div>
      <h3 className="text-lg font-semibold text-gray-900">Sedes</h3>
      <p className="text-sm text-gray-600">Creá o editá las sedes. Al crear o editar una cancha, elegí a qué sede pertenece.</p>
    </div>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{inventory.locations.map(location=>{
      const assignedCourts=courts.filter(court=>court.stockLocationId===location.id);
      return <div key={location.id} className="rounded-lg border border-gray-200 p-4 space-y-2">
        <div className="flex items-center justify-between gap-3">
          <h4 className="font-semibold text-gray-900">{location.name}</h4>
          <button type="button" disabled={saving} onClick={()=>{setEditing(location.id);setName(location.name);setError('');}} className="rounded-lg border border-gray-300 px-3 py-1 text-sm text-gray-700 hover:bg-gray-50" aria-label={`Editar sede ${location.name}`}>Editar</button>
        </div>
        <p className="text-sm text-gray-600">{assignedCourts.length ? assignedCourts.map(court=>court.name).join(', ') : 'Sin canchas asignadas'}</p>
      </div>;
    })}</div>
    <form onSubmit={save} className="flex flex-wrap items-end gap-3">
      <label className="text-sm font-medium text-gray-700">{editing ? 'Nombre de la sede' : 'Nueva sede'}
        <input aria-label={editing ? 'Nombre de la sede' : 'Nueva sede'} value={name} onChange={event=>setName(event.target.value)} required maxLength={100} disabled={saving} className="mt-1 block rounded-lg border border-gray-300 p-3" placeholder="Ej.: CAAM o R24" />
      </label>
      <button disabled={saving} className="rounded-lg bg-green-600 px-4 py-3 font-medium text-white disabled:opacity-50">{saving ? 'Guardando…' : editing ? 'Guardar sede' : 'Agregar sede'}</button>
      {editing && <button type="button" disabled={saving} onClick={()=>{setEditing(null);setName('');setError('');}} className="rounded-lg border border-gray-300 px-4 py-3 text-gray-700">Cancelar</button>}
    </form>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
  </section>;
}
