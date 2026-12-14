import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, X } from 'lucide-react';
import { playerAnnouncementsService, type PlayerAnnouncement } from '../services/playerAnnouncementsService';
import AnnouncementMessage from './AnnouncementMessage';

function clearAnnouncementTarget(id: string) {
  const url = new URL(window.location.href);
  if (url.searchParams.get('playerAnnouncement') !== id) return;
  url.searchParams.delete('playerAnnouncement');
  window.history.replaceState(window.history.state, '', url);
}

export default function PlayerAnnouncements({ userId }: { userId: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [items, setItems] = useState<PlayerAnnouncement[]>([]);
  const [unread, setUnread] = useState(0);
  const [cursor, setCursor] = useState<PlayerAnnouncement | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<PlayerAnnouncement | null>(null);
  const [opening, setOpening] = useState(false);
  const [requestedId, setRequestedId] = useState<string | null>(null);
  const [messageError, setMessageError] = useState<string | null>(null);
  const [readAttempt, setReadAttempt] = useState(0);
  const detailSequence = useRef(0);
  const sequence = useRef(0);
  const refresh = useCallback(async () => {
    const current = ++sequence.current;
    setLoading(true);
    try {
      const result = await playerAnnouncementsService.list(cursor);
      if (current !== sequence.current) return;
      setItems(result.items); setUnread(result.unreadCount); setError(null);
    } catch { if (current === sequence.current) setError('No se pudieron actualizar tus notificaciones.'); }
    finally { if (current === sequence.current) setLoading(false); }
  }, [cursor]);
  const openMessage = useCallback(async (id: string, known?: PlayerAnnouncement) => {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return;
    const current = ++detailSequence.current;
    setRequestedId(id); setSelected(null); setMessageError(null); setOpening(true);
    if (!dialog.current?.open) dialog.current?.showModal();
    try {
      const item = known ?? await playerAnnouncementsService.get(id);
      if (current !== detailSequence.current || !dialog.current?.open) return;
      setSelected(item);
      clearAnnouncementTarget(id);
    } catch {
      if (current === detailSequence.current) setMessageError('No se pudo abrir la notificación. Revisá tu conexión o volvé a intentar.');
    } finally { if (current === detailSequence.current) setOpening(false); }
  }, []);
  const backToInbox = () => {
    if (requestedId) clearAnnouncementTarget(requestedId);
    detailSequence.current++; setSelected(null); setRequestedId(null); setOpening(false); setMessageError(null);
  };
  // Mark only after the selected message is rendered in a visible, open dialog.
  useEffect(() => {
    if (!selected || selected.read_at) return;
    let cancelled = false, marking = false;
    const markRead = async () => {
      if (cancelled || marking || !dialog.current?.open || document.visibilityState !== 'visible') return;
      marking = true; setMessageError(null);
      try {
        await playerAnnouncementsService.read(selected.id);
        if (cancelled) return;
        setSelected(previous => previous?.id === selected.id ? { ...previous, read_at: new Date().toISOString() } : previous);
        void refresh();
      } catch { if (!cancelled) setMessageError('No se pudo marcar el mensaje como leído.'); }
      finally { marking = false; }
    };
    void markRead();
    document.addEventListener('visibilitychange',markRead);
    return () => { cancelled = true; document.removeEventListener('visibilitychange',markRead); };
  }, [selected, refresh, readAttempt]);
  useEffect(() => {
    void refresh();
    const update = () => { if (document.visibilityState === 'visible') void refresh(); };
    const timer = window.setInterval(update, 30000);
    window.addEventListener('focus', update);
    window.addEventListener('online', update);
    document.addEventListener('visibilitychange', update);
    const invalidate = () => { sequence.current++; };
    return () => { invalidate(); window.clearInterval(timer); window.removeEventListener('focus', update); window.removeEventListener('online', update); document.removeEventListener('visibilitychange', update); };
  }, [userId, refresh]);
  useEffect(() => {
    const url = new URL(window.location.href);
    const target = url.searchParams.get('playerAnnouncement');
    if (target) void openMessage(target);
    const onMessage = (event: MessageEvent) => { if (event.data?.type === 'OPEN_PLAYER_ANNOUNCEMENT' && typeof event.data.id === 'string') void openMessage(event.data.id); };
    navigator.serviceWorker?.addEventListener('message', onMessage);
    return () => { detailSequence.current++; navigator.serviceWorker?.removeEventListener('message', onMessage); };
  }, [openMessage]);
  return <>
    <div className="mb-4 flex justify-end"><button type="button" onClick={() => { dialog.current?.showModal(); void refresh(); }} className="inline-flex min-h-11 items-center gap-2 rounded-lg border bg-white px-3 py-2 text-sm"><Bell className="h-5 w-5" />Notificaciones{unread > 0 && <span className="rounded-full bg-red-600 px-2 text-white">{unread}</span>}</button></div>
    <dialog ref={dialog} onClose={backToInbox} aria-labelledby="player-announcements-title" className="m-auto max-h-[90dvh] w-[calc(100%_-_2rem)] max-w-2xl overflow-y-auto rounded-xl bg-white p-5 shadow-xl backdrop:bg-black/50">
      <div className="mb-4 flex items-center justify-between"><h2 id="player-announcements-title" className="text-lg font-semibold">Notificaciones del club</h2><button type="button" aria-label="Cerrar notificaciones" onClick={() => dialog.current?.close()} className="p-2"><X className="h-5 w-5" /></button></div>
      {error && <p role="alert" className="mb-3 text-sm text-red-700">{error}</p>}
      {messageError && <p role="alert" className="mb-3 text-sm text-red-700">{messageError} {requestedId && <button type="button" onClick={() => { if (selected) setReadAttempt(value => value+1); else void openMessage(requestedId); }} className="underline">Volver a intentar</button>}</p>}
      {opening ? <p role="status" className="py-5 text-sm text-gray-500">Abriendo notificación…</p> : selected ? <><button type="button" onClick={backToInbox} className="mb-4 min-h-11 text-sm text-blue-700">Volver a la bandeja</button><h3 className="break-words font-semibold">{selected.title}</h3><AnnouncementMessage body={selected.body} className="mt-3" /></> : <>
        <div className="mb-3 flex justify-between text-sm"><span>{unread} sin leer</span><button type="button" disabled={loading} onClick={() => void refresh()} className="text-blue-700">Actualizar</button></div>
        {!items.length && <p role="status" className="py-5 text-sm text-gray-500">{loading ? 'Cargando…' : 'No tenés notificaciones.'}</p>}
        <div className="space-y-2">{items.slice(0,30).map(item => <button key={item.id} type="button" className={`w-full rounded-lg border p-3 text-left ${item.read_at ? 'bg-white' : 'border-blue-200 bg-blue-50'}`} onClick={() => void openMessage(item.id,item)}><span className="block break-words font-medium">{item.title}{!item.read_at && <span className="ml-2 text-xs text-blue-700">Sin leer</span>}</span><span className="mt-1 block text-xs text-gray-500">{new Date(item.created_at).toLocaleString('es-AR')}</span></button>)}</div>
        <div className="mt-4 flex justify-between text-sm"><button disabled={!cursor || loading} type="button" onClick={() => setCursor(null)} className="min-h-11 text-blue-700 disabled:opacity-40">Más recientes</button>{items.length > 30 && <button type="button" disabled={loading} onClick={() => setCursor(items[29])} className="min-h-11 text-blue-700">Ver anteriores</button>}</div>
      </>}
    </dialog>
  </>;
}
