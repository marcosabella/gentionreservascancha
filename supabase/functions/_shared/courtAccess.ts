// null means all courts (including courts added later); [] means no courts.
export function normalizeCourtIds(value: unknown): string[] | null {
  if (value === null || value === undefined) return null;
  if (!Array.isArray(value) || value.some(id => typeof id !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id))) {
    throw new Error('La asignación de canchas no es válida');
  }
  return [...new Set((value as string[]).map(id => id.toLowerCase()))];
}

export function canAccessCourt(user: { role: string; courtIds?: readonly string[] | null } | null | undefined, courtId: string): boolean {
  if (!user) return false;
  return user.role !== 'employee' || user.courtIds == null || user.courtIds.includes(courtId);
}

export async function validateEmployeeCourts(client: { from: (table: string) => any }, value: unknown): Promise<string[] | null> {
  const ids = normalizeCourtIds(value);
  if (ids?.length) {
    const { data, error } = await client.from('courts').select('id').in('id', ids);
    if (error) throw error;
    if (data?.length !== ids.length) throw new Error('Alguna de las canchas seleccionadas ya no existe');
  }
  return ids;
}
