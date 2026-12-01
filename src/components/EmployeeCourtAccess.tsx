import type { Court, StockLocation } from '../types';

interface Props {
  courts: Court[];
  locations?: StockLocation[];
  value: string[] | null;
  onChange: (ids: string[] | null) => void;
}

export default function EmployeeCourtAccess({ courts, locations = [], value, onChange }: Props) {
  return <fieldset className="rounded-lg border border-gray-200 p-4 space-y-3">
    <legend className="px-1 font-semibold text-gray-900">Canchas asignadas</legend>
    <p className="text-sm text-gray-600">El empleado solo podrá consultar y gestionar reservas, turnos fijos y bloqueos de estas canchas.</p>
    <label className="flex items-center gap-2 text-sm font-medium text-gray-900">
      <input type="checkbox" checked={value === null} onChange={event => onChange(event.target.checked ? null : [])} />
      Todas las canchas, incluidas las que se agreguen después
    </label>
    {value !== null && <div className="space-y-2">
      {locations.length>0 && <div className="space-y-2 rounded-lg bg-gray-50 p-3">
        <p className="text-sm font-semibold text-gray-800">Acceso por sede</p>
        <p className="text-xs text-gray-600">Seleccionar una sede asigna sus canchas. El empleado accede al stock de las sedes asignadas según sus permisos.</p>
        {locations.map(location=>{
          const locationCourts=courts.filter(court=>court.stockLocationId===location.id);
          if (locationCourts.length===0) return null;
          const ids=locationCourts.map(court=>court.id);
          return <label key={location.id} className="flex items-center gap-2 text-sm text-gray-800">
            <input type="checkbox" aria-label={`Acceso a la sede ${location.name}`} checked={ids.every(id=>value.includes(id))} onChange={event=>onChange(event.target.checked ? [...new Set([...value,...ids])] : value.filter(id=>!ids.includes(id)))} />
            {location.name} · {locationCourts.map(court=>court.name).join(', ')}
          </label>;
        })}
      </div>}
      {courts.map(court => <label key={court.id} className="flex items-center gap-2 text-sm text-gray-800">
        <input type="checkbox" checked={value.includes(court.id)} onChange={event => onChange(event.target.checked ? [...value, court.id] : value.filter(id => id !== court.id))} />
        {court.name}
      </label>)}
      {!courts.length && <p className="text-sm text-amber-700">Primero creá las canchas o habilitá el acceso a todas.</p>}
      {!value.length && <p className="text-sm text-gray-600">Sin canchas asignadas: no tendrá acceso a reservas hasta que selecciones una.</p>}
    </div>}
  </fieldset>;
}
