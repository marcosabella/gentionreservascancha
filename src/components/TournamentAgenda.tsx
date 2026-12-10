import { useState } from 'react';
import { FileDown, Printer, X } from 'lucide-react';
import type { Tournament } from '../types';
import { complexLogo, complexName } from '../config/complex';
import { exportTournamentAgenda, tournamentAgendaGroups } from '../utils/tournamentAgenda';

export default function TournamentAgenda({tournaments}: {tournaments: Tournament[]}) {
  const [open,setOpen] = useState(false);
  const [selected,setSelected] = useState<string[]>([]);
  const [from,setFrom] = useState('');
  const [to,setTo] = useState('');
  const [includePending,setIncludePending] = useState(false);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const chosen = tournaments.filter(t=>selected.includes(t.id));
  const invalidDates = Boolean(from && to && from > to);
  const groups = invalidDates ? [] : tournamentAgendaGroups(chosen,{from,to,includePending});
  const count = groups.reduce((total,group)=>total+group.rows.length,0);
  const start = () => {
    setSelected(tournaments.filter(t=>t.isActive).map(t=>t.id));
    const today = new Date();
    const friday = new Date(today.getFullYear(),today.getMonth(),today.getDate() + (today.getDay()===0 ? -2 : 5-today.getDay()));
    const sunday = new Date(friday.getFullYear(),friday.getMonth(),friday.getDate()+2);
    const localDate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
    setFrom(localDate(friday)); setTo(localDate(sunday)); setError(''); setOpen(true);
  };
  const generate = async (print: boolean) => {
    if (busy || !count || invalidDates) return;
    setBusy(true); setError('');
    try { await exportTournamentAgenda(chosen,{from,to,includePending,brand:{name:complexName,logo:complexLogo}},print); setOpen(false); }
    catch (e) { setError(e instanceof Error ? e.message : 'No se pudo generar la agenda.'); }
    finally { setBusy(false); }
  };
  return <>
    <button type="button" disabled={!tournaments.length} onClick={start} className="inline-flex h-10 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-gray-300 bg-white px-4 py-0 text-base font-normal leading-normal text-gray-700 hover:bg-gray-50 disabled:opacity-50"><Printer className="h-4 w-4" />Agenda general de torneos</button>
    {open && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={e=>{if(e.target===e.currentTarget && !busy) setOpen(false);}} onKeyDown={e=>{if(e.key==='Escape' && !busy) setOpen(false);}}>
      <div role="dialog" aria-modal="true" aria-labelledby="tournament-agenda-title" className="max-h-[90vh] w-full max-w-xl space-y-5 overflow-y-auto rounded-xl bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between gap-4">
          <div><h3 id="tournament-agenda-title" className="text-xl font-bold text-gray-900">Agenda general de torneos</h3><p className="mt-1 text-sm text-gray-600">{complexName} · Todos los partidos ordenados por día y hora.</p></div>
          <button type="button" autoFocus disabled={busy} aria-label="Cerrar agenda" onClick={()=>setOpen(false)} className="rounded p-1 text-gray-500 hover:bg-gray-100"><X className="h-5 w-5" /></button>
        </div>
        <fieldset disabled={busy} className="space-y-4">
          <legend className="mb-2 text-sm font-medium text-gray-700">Elegí los torneos que querés incluir</legend>
          <div className="max-h-48 space-y-2 overflow-y-auto">
            {tournaments.map(t=><label key={t.id} className="flex cursor-pointer items-center gap-3 rounded-lg border border-gray-200 p-3 text-sm"><input type="checkbox" className="h-4 w-4 accent-green-600" checked={selected.includes(t.id)} onChange={e=>setSelected(e.target.checked ? [...selected,t.id] : selected.filter(id=>id!==t.id))} /><span>{t.name}{!t.isActive && <span className="ml-2 text-gray-500">(inactivo)</span>}</span></label>)}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="text-sm font-medium text-gray-700">Desde<input type="date" value={from} onChange={e=>setFrom(e.target.value)} className="mt-1 block w-full rounded-lg border border-gray-300 p-2" /></label>
            <label className="text-sm font-medium text-gray-700">Hasta<input type="date" value={to} onChange={e=>setTo(e.target.value)} className="mt-1 block w-full rounded-lg border border-gray-300 p-2" /></label>
          </div>
          <label className="flex items-center gap-3 text-sm text-gray-700"><input type="checkbox" checked={includePending} onChange={e=>setIncludePending(e.target.checked)} className="h-4 w-4 accent-green-600" />Incluir pendientes de programación al final</label>
        </fieldset>
        {invalidDates ? <p role="alert" className="text-sm text-red-700">La fecha desde debe ser anterior o igual a la fecha hasta.</p> : <p role="status" className="text-sm text-gray-600">{!chosen.length ? 'Seleccioná al menos un torneo.' : `${chosen.length} torneo(s) · ${count} partido(s) para imprimir.`}{chosen.length>0 && count===0 && ' No hay partidos para esta selección.'}</p>}
        {error && <p role="alert" className="rounded bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {busy && <p role="status" className="text-sm text-gray-600">Preparando agenda...</p>}
        <div className="flex flex-wrap justify-end gap-2 border-t pt-4">
          <button type="button" disabled={busy} onClick={()=>setOpen(false)} className="rounded-lg border px-4 py-2 text-sm disabled:opacity-50">Cancelar</button>
          <button type="button" disabled={busy || !count || invalidDates} onClick={()=>void generate(true)} className="inline-flex items-center gap-2 rounded-lg border px-4 py-2 text-sm disabled:opacity-50"><Printer className="h-4 w-4" />Imprimir</button>
          <button type="button" disabled={busy || !count || invalidDates} onClick={()=>void generate(false)} className="inline-flex items-center gap-2 rounded-lg bg-green-600 px-4 py-2 text-sm text-white disabled:opacity-50"><FileDown className="h-4 w-4" />Exportar a PDF</button>
        </div>
      </div>
    </div>}
  </>;
}
