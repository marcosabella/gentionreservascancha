import type { CurrentAccountEntry, PlayerProfile, Sale, Tournament, TournamentRegistration } from '../types';
import { getArgentinaDateString, getArgentinaTimeString } from './date';

// Account payments are general credits: apply them to the oldest debts first.
export function tournamentRegistrationBalances(entries: CurrentAccountEntry[]) {
  const credits = new Map<string, number>();
  const balances = new Map<string, number>();
  const cents = (amount: number) => Math.round(amount * 100);
  for (const entry of entries) {
    if (entry.type === 'credit') credits.set(entry.playerId, (credits.get(entry.playerId) || 0) + cents(entry.amount));
  }
  const debits = entries.filter(entry => entry.type === 'debit').slice().sort((a, b) =>
    `${a.date}T${a.time}`.localeCompare(`${b.date}T${b.time}`) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  for (const entry of debits) {
    const available = credits.get(entry.playerId) || 0;
    const applied = Math.min(available, cents(entry.amount));
    credits.set(entry.playerId, available - applied);
    if (entry.relatedSaleId) {
      const key = `${entry.playerId}:${entry.relatedSaleId}`;
      balances.set(key, (balances.get(key) || 0) + (cents(entry.amount) - applied) / 100);
    }
  }
  return balances;
}

export function tournamentRegistrationPreview(tournament: Pick<Tournament, 'pairs' | 'registrationFee' | 'registrations'>, players: PlayerProfile[]) {
  const ids = [...new Set(tournament.pairs.flatMap(pair => [pair.player1Id, pair.player2Id].filter((id): id is string => Boolean(id))))];
  const registered = new Set((tournament.registrations || []).map(item => item.playerId));
  const pending = ids.filter(id => !registered.has(id)).map(id => ({
    id, player: players.find(player => player.id === id),
    name: players.find(player => player.id === id)?.name || tournament.pairs.flatMap(pair => [
      { id: pair.player1Id, name: pair.player1Name }, { id: pair.player2Id, name: pair.player2Name },
    ]).find(player => player.id === id)?.name || 'Jugador no disponible',
  }));
  const fee = tournament.registrationFee || 0;
  const validFee = Number.isFinite(fee) && fee > 0 && fee <= 999999999999.99 && Math.abs(fee * 100 - Math.round(fee * 100)) < 0.001;
  return { ids, pending, blocked: pending.filter(item => !item.player?.currentAccountEnabled), validFee,
    fee, total: Math.round(fee * pending.length * 100) / 100, alreadyGenerated: ids.length - pending.length };
}

// Same operation for the existing in-memory mode; the database uses one atomic RPC.
export function buildTournamentRegistrationBatch(tournament: Tournament, players: PlayerProfile[], now: Date) {
  const preview = tournamentRegistrationPreview(tournament, players);
  if (!preview.validFee) throw new Error('Ingresá un importe de inscripción mayor a cero, con hasta dos decimales.');
  if (!preview.ids.length) throw new Error('Agregá jugadores al torneo antes de generar las inscripciones.');
  if (preview.blocked.length) throw new Error('Habilitá la cuenta corriente de todos los jugadores pendientes antes de generar.');
  const date = getArgentinaDateString(now);
  const time = getArgentinaTimeString(now);
  const sales: Sale[] = [], entries: CurrentAccountEntry[] = [], registrations: TournamentRegistration[] = [];
  for (const item of preview.pending) {
    const player = item.player!;
    const saleId = crypto.randomUUID();
    const description = `Inscripción al torneo ${tournament.name}`;
    sales.push({ id: saleId, type: 'direct', date, time, customerType: 'registered',
      customer: { id: player.id, name: player.name, email: player.email, phone: player.phone },
      items: [{ id: crypto.randomUUID(), consumableId: `tournament-registration:${tournament.id}`, name: description, quantity: 1, price: preview.fee, subtotal: preview.fee }],
      totalAmount: preview.fee, paymentMethod: 'current_account', notes: description, createdAt: now.toISOString() });
    entries.push({ id: crypto.randomUUID(), playerId: player.id, type: 'debit', amount: preview.fee,
      description, date, time, relatedSaleId: saleId, createdAt: now.toISOString() });
    registrations.push({ playerId: player.id, playerName: player.name, amount: preview.fee, saleId, createdAt: now.toISOString() });
  }
  return { sales, entries, tournament: { ...tournament, registrations: [...(tournament.registrations || []), ...registrations] } };
}
