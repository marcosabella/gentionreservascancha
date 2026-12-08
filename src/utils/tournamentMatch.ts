import type { TournamentMatch } from '../types';

export function tournamentMatchSideName(
  match: TournamentMatch,
  side: 1 | 2,
  pairName: (id: string) => string | undefined,
  fallback = 'A definir'
): string {
  const id = side === 1 ? match.pair1Id : match.pair2Id;
  if (id) return pairName(id) || fallback;
  const label = side === 1 ? match.pair1Label : match.pair2Label;
  return (match.stage === 'playoff' && label?.trim()) || fallback;
}
