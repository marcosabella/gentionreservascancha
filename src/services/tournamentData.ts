import type { Tournament } from '../types';

export function isMissingTournamentBillingSchema(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const detail = error as { code?: string; message?: string; details?: string; hint?: string };
  return ['PGRST200', 'PGRST204', 'PGRST205', '42P01', '42703'].includes(detail.code || '') &&
    /tournament_registrations|registration_fee/i.test([detail.message, detail.details, detail.hint].join(' '));
}

export const tournamentFromRow = (data: any): Tournament => ({
  id: data.id, name: data.name, isActive: data.is_active,
  pairs: data.pairs || [], zones: data.zones || [], playoffRounds: data.playoff_rounds || [], matches: data.matches || [],
  registrationFee: Number(data.registration_fee || 0),
  registrations: (data.tournament_registrations || []).map((item: any) => ({
    playerId: item.player_id, playerName: item.player_name, amount: Number(item.amount), saleId: item.sale_id, createdAt: item.created_at,
  })),
  createdAt: data.created_at,
});

export async function loadTournamentRows(client: any) {
  let result = await client.from('tournaments').select('*, tournament_registrations(*)').order('created_at', { ascending: false });
  let billingAvailable = true;
  if (isMissingTournamentBillingSchema(result.error)) {
    // A staged frontend change must not stop the other modules loading on an older backend.
    billingAvailable = false;
    result = await client.from('tournaments').select('*').order('created_at', { ascending: false });
  }
  if (result.error) throw result.error;
  return { data: result.data || [], billingAvailable };
}

export async function saveTournamentRow(client: any, tournament: Partial<Tournament>, id?: string) {
  const fields = { name: tournament.name, is_active: tournament.isActive, pairs: tournament.pairs,
    zones: tournament.zones, playoff_rounds: tournament.playoffRounds, matches: tournament.matches };
  const write = (withBilling: boolean) => {
    const values = withBilling ? { ...fields, registration_fee: tournament.registrationFee ?? (id ? undefined : 0) } : fields;
    const query = id ? client.from('tournaments').update(values).eq('id', id) : client.from('tournaments').insert(values);
    return query.select(withBilling ? '*, tournament_registrations(*)' : '*').single();
  };
  let result = await write(true);
  if (isMissingTournamentBillingSchema(result.error)) {
    if (tournament.registrationFee) throw new Error('La generación de inscripciones todavía no está habilitada en la base conectada.');
    // Only schema/planning failures can reach this retry; ordinary write errors are never retried.
    result = await write(false);
  }
  if (result.error) throw result.error;
  return tournamentFromRow(result.data);
}
