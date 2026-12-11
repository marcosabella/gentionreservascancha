import { useRef, useState } from 'react';
import { announcementEmojis } from '../utils/announcementEmojis';

export default function AnnouncementTitleInput({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [showEmojis, setShowEmojis] = useState(false);
  const [notice, setNotice] = useState('');
  function insert(emoji: string) {
    const start = input.current?.selectionStart ?? value.length;
    const end = input.current?.selectionEnd ?? start;
    const next = value.slice(0,start) + emoji + value.slice(end);
    if (next.length > 100) { setNotice('No hay espacio suficiente. El título admite hasta 100 caracteres.'); return; }
    onChange(next); setNotice('');
    requestAnimationFrame(() => { input.current?.focus(); input.current?.setSelectionRange(start+emoji.length,start+emoji.length); });
  }
  return <div className="space-y-2">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <label htmlFor="announcement-title" className="block text-sm font-medium">Título</label>
      <button type="button" aria-expanded={showEmojis} aria-controls="announcement-title-emojis" onMouseDown={event => event.preventDefault()} onClick={() => setShowEmojis(previous => !previous)} className="min-h-10 rounded-lg border px-3 text-sm">😊 Emojis del título</button>
    </div>
    {showEmojis && <div id="announcement-title-emojis" role="group" aria-label="Elegir emoji para el título" className="flex flex-wrap gap-1 rounded-lg border bg-gray-50 p-2">{announcementEmojis.map(emoji => <button type="button" key={emoji} aria-label={`Insertar ${emoji} en el título`} className="min-h-11 min-w-11 rounded-lg text-xl hover:bg-white" onMouseDown={event => event.preventDefault()} onClick={() => insert(emoji)}>{emoji}</button>)}</div>}
    <input id="announcement-title" ref={input} required maxLength={100} value={value} onChange={event => { onChange(event.target.value); setNotice(''); }} aria-describedby="announcement-title-count" className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2" />
    <p id="announcement-title-count" className="text-xs text-gray-500">{value.length}/100</p>
    {notice && <p role="status" className="text-sm text-amber-800">{notice}</p>}
  </div>;
}
