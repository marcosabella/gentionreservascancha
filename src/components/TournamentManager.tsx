import PlayerEditForm from './PlayerEditForm';
import TournamentAgenda from './TournamentAgenda';
import { tournamentRegistrationBalances, tournamentRegistrationPreview } from '../utils/tournamentRegistration';
import { formatCurrency } from '../utils/timeSlots';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActionButton } from '../config/AccessContext';
import { Check, GitBranch, List, Plus, Save, Search, Trash2, Trophy, User, Users, X, Printer, FileDown } from 'lucide-react';
import { complexLogo, complexName } from '../config/complex';
import { exportTournamentReport, tournamentReportChoices, type TournamentReportSectionId } from '../utils/tournamentReport';
import { tournamentMatchSideName } from '../utils/tournamentMatch';
import {
  PlayerProfile,
  CurrentAccountEntry,
  Sale,
  Tournament,
  TournamentMatch,
  TournamentPair,
  TournamentPlayoffRound,
  TournamentSetScore,
  TournamentZone
} from '../types';

interface TournamentManagerProps {
  tournaments: Tournament[];
  players: PlayerProfile[];
  currentAccountEntries?: CurrentAccountEntry[];
  sales?: Sale[];
  isAdmin: boolean;
  canDelete?: boolean;
  isEmployee?: boolean;
  registrationBillingAvailable?: boolean;
  onSave: (tournament: Omit<Tournament, 'id' | 'createdAt'> & { id?: string }) => Promise<Tournament | undefined>;
  onCreatePlayer?: (player: Omit<PlayerProfile, 'id' | 'createdAt' | 'totalBookings' | 'lastBooking'> & { id?: string }) => Promise<PlayerProfile>;
  onGenerateRegistrations?: (tournament: Tournament) => Promise<{ count: number; tournament: Tournament }>;
  onViewRegistrationSale?: (sale: Sale) => void;
  onDelete: (tournamentId: string) => void;
}

const emptySet = (): TournamentSetScore => ({ pair1Games: 0, pair2Games: 0 });

const formatShortDate = (date: string): string => {
  const [year, month, day] = date.split('-');
  if (!year || !month || !day) return date;

  return `${day}/${month}/${year.slice(-2)}`;
};

const createEmptyTournament = (): Omit<Tournament, 'id' | 'createdAt'> => ({
  name: 'Nuevo torneo',
  isActive: false,
  pairs: [],
  zones: [],
  playoffRounds: [],
  matches: []
});

const getWinnerPairId = (match: TournamentMatch) => {
  if (!match.pair1Id || !match.pair2Id) return undefined;

  const pair1Sets = match.sets.filter(set => set.pair1Games > set.pair2Games).length;
  const pair2Sets = match.sets.filter(set => set.pair2Games > set.pair1Games).length;

  if (pair1Sets >= 2) return match.pair1Id;
  if (pair2Sets >= 2) return match.pair2Id;
  return undefined;
};

type PairSearchTarget = 'player1' | 'player2' | 'complete' | 'editPlayer1' | 'editPlayer2';

const TournamentManager: React.FC<TournamentManagerProps> = ({
  tournaments,
  players: registeredPlayers,
  currentAccountEntries = [],
  sales = [],
  isAdmin,
  canDelete = true,
  isEmployee = false,
  registrationBillingAvailable = true,
  onSave,
  onCreatePlayer,
  onGenerateRegistrations,
  onViewRegistrationSale,
  onDelete
}) => {
  const [createdPlayers, setCreatedPlayers] = useState<PlayerProfile[]>([]);
  const players = [...registeredPlayers, ...createdPlayers.filter(player => !registeredPlayers.some(item => item.id === player.id))];
  const [showNewPlayer, setShowNewPlayer] = useState(false);
  const [saving, setSaving] = useState(false);
  const [preparingReport, setPreparingReport] = useState(false);
  const [reportSections,setReportSections] = useState<TournamentReportSectionId[]>(()=>tournamentReportChoices.map(choice=>choice.id));
  const [showReportOptions,setShowReportOptions] = useState(false);
  const [reportError, setReportError] = useState('');
  const savingRef = useRef(false);
  const [saveMessage, setSaveMessage] = useState('');
  const [showRegistrationReview, setShowRegistrationReview] = useState(false);
  const [showGeneratedRegistrations, setShowGeneratedRegistrations] = useState(false);
  const [registrationSearch, setRegistrationSearch] = useState('');
  const [registrationPaymentFilter, setRegistrationPaymentFilter] = useState<'all' | 'paid' | 'pending'>('all');

  useEffect(() => {
    if (showGeneratedRegistrations) {
      setRegistrationSearch('');
      setRegistrationPaymentFilter('all');
    }
  }, [showGeneratedRegistrations]);
  const persistDraft = async (next: typeof draft) => {
    if (savingRef.current) return false;
    savingRef.current = true;
    setSaving(true);
    setSaveMessage('Guardando...');
    try {
      const saved = await onSave(next);
      if (!saved) { setSaveMessage('No se pudo guardar. Intenta nuevamente.'); return false; }
      setDraft(saved);
      setSelectedId(saved.id);
      setSaveMessage('Cambios guardados');
      return true;
    } catch {
      setSaveMessage('No se pudo guardar. Intenta nuevamente.');
      return false;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const activeTournaments = useMemo(
    () => tournaments.filter(tournament => tournament.isActive || isEmployee),
    [tournaments, isEmployee]
  );
  const activeTournament = activeTournaments[0];
  const [selectedId, setSelectedId] = useState(activeTournament?.id || tournaments[0]?.id || 'new');
  const selectedTournament = tournaments.find(tournament => tournament.id === selectedId);
  const [draft, setDraft] = useState<Omit<Tournament, 'id' | 'createdAt'> & { id?: string }>(
    selectedTournament || createEmptyTournament()
  );
  const [pairPlayer1, setPairPlayer1] = useState('');
  const [pairPlayer2, setPairPlayer2] = useState('');
  const [pairSearchTarget, setPairSearchTarget] = useState<PairSearchTarget | null>(null);
  const [pairSearchTerm, setPairSearchTerm] = useState('');
  const [pairSearchSubmittedTerm, setPairSearchSubmittedTerm] = useState('');
  const [completingPairId, setCompletingPairId] = useState<string | null>(null);
  const [zoneCount, setZoneCount] = useState(Math.max(draft.zones.length, 1));
  const [roundName, setRoundName] = useState('8vos de final');
  const [roundMatchCount, setRoundMatchCount] = useState(8);
  const [activeView, setActiveView] = useState<'pairs' | 'zones' | 'schedule' | 'playoff'>('pairs');
  const [playoffDisplayView, setPlayoffDisplayView] = useState<'matches' | 'bracket'>('matches');
  const [selectedZoneId, setSelectedZoneId] = useState<string | null>(null);
  const bracketRef = useRef<HTMLDivElement | null>(null);
  const bracketMatchRefs = useRef(new Map<string, HTMLDivElement>());
  const [bracketConnections, setBracketConnections] = useState<string[]>([]);
  const registrationPreview = tournamentRegistrationPreview(draft, players);
  const registrationBalances = useMemo(() => tournamentRegistrationBalances(currentAccountEntries), [currentAccountEntries]);
  const hasRegistrations = Boolean(draft.registrations?.length);
  const normalizeRegistrationName = (name: string) => name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('es').trim();
  const registrationSearchTerm = normalizeRegistrationName(registrationSearch);
  const filteredRegistrations = (draft.registrations || []).map(item => {
    const sale = sales.find(sale => sale.id === item.saleId);
    const deleted = !item.saleId || !sale;
    const balance = item.saleId ? registrationBalances.get(`${item.playerId}:${item.saleId}`) : undefined;
    const paid = !deleted && (balance === 0 || (balance === undefined && sale.paymentMethod !== 'current_account' && !sale.distribution));
    return { item, sale, deleted, balance, paid };
  }).filter(({ item, deleted, paid }) =>
    normalizeRegistrationName(item.playerName).includes(registrationSearchTerm) &&
    (registrationPaymentFilter === 'all' || (registrationPaymentFilter === 'paid' ? paid : !deleted && !paid))
  );
  const generateRegistrations = async () => {
    if (savingRef.current || !registrationBillingAvailable || !onGenerateRegistrations || !registrationPreview.validFee || registrationPreview.blocked.length || !registrationPreview.pending.length) return;
    savingRef.current = true;
    setSaving(true);
    setSaveMessage('Generando inscripciones...');
    try {
      const saved = await onSave(draft);
      if (!saved) { setSaveMessage('No se pudo guardar el torneo. No se generaron inscripciones.'); return; }
      setDraft(saved);
      setSelectedId(saved.id);
      const result = await onGenerateRegistrations(saved);
      setDraft(result.tournament);
      setShowRegistrationReview(false);
      setShowGeneratedRegistrations(true);
      setSaveMessage(result.count > 0 ? `${result.count} inscripciones generadas en Ventas y Cuenta Corriente.` : 'Las inscripciones ya estaban generadas. No se duplicaron cargos.');
    } catch (error) {
      setSaveMessage(error && typeof error === 'object' && 'message' in error ? String(error.message) : 'No se pudieron generar las inscripciones.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const playerTournament = activeTournaments.find(tournament => tournament.id === selectedId) || activeTournament;
  const readOnlyTournament = isAdmin ? draft : playerTournament;

  useEffect(() => {
    if (!isAdmin && activeTournament && !activeTournaments.some(tournament => tournament.id === selectedId)) {
      setSelectedId(activeTournament.id);
    }
  }, [isAdmin, activeTournament, activeTournaments, selectedId]);

  const pairNameById = useMemo(() => {
    const map = new Map<string, string>();
    readOnlyTournament?.pairs.forEach(pair => {
      map.set(pair.id, `${pair.player1Name} / ${pair.player2Name || 'Pendiente'}`);
    });
    return map;
  }, [readOnlyTournament]);

  const sortedPlayoffRounds = useMemo(
    () => (readOnlyTournament?.playoffRounds || []).slice().sort((a, b) => a.order - b.order),
    [readOnlyTournament?.playoffRounds]
  );
  const playoffMatchesByRound = (roundId: string) =>
    (readOnlyTournament?.matches || []).filter(match => match.stage === 'playoff' && match.roundId === roundId);

  useLayoutEffect(() => {
    if (activeView !== 'playoff' || playoffDisplayView !== 'bracket') {
      setBracketConnections([]);
      return;
    }

    const bracket = bracketRef.current;
    if (!bracket) return;

    const updateConnections = () => {
      const bracketRect = bracket.getBoundingClientRect();
      const connections: string[] = [];

      sortedPlayoffRounds.slice(0, -1).forEach((round, roundIndex) => {
        const playoffMatches = readOnlyTournament?.matches || [];
        const currentMatches = playoffMatches.filter(
          match => match.stage === 'playoff' && match.roundId === round.id
        );
        const nextMatches = playoffMatches.filter(
          match =>
            match.stage === 'playoff' &&
            match.roundId === sortedPlayoffRounds[roundIndex + 1].id
        );
        if (currentMatches.length === 0 || nextMatches.length === 0) return;

        currentMatches.forEach((match, matchIndex) => {
          const nextIndex = Math.min(
            Math.floor((matchIndex * nextMatches.length) / currentMatches.length),
            nextMatches.length - 1
          );
          const currentElement = bracketMatchRefs.current.get(match.id);
          const nextElement = bracketMatchRefs.current.get(nextMatches[nextIndex].id);
          if (!currentElement || !nextElement) return;

          const currentRect = currentElement.getBoundingClientRect();
          const nextRect = nextElement.getBoundingClientRect();
          const startX = currentRect.right - bracketRect.left;
          const startY = currentRect.top + currentRect.height / 2 - bracketRect.top;
          const endX = nextRect.left - bracketRect.left;
          const endY = nextRect.top + nextRect.height / 2 - bracketRect.top;
          const middleX = startX + (endX - startX) / 2;

          connections.push(`M ${startX} ${startY} H ${middleX} V ${endY} H ${endX}`);
        });
      });

      setBracketConnections(connections);
    };

    const frame = requestAnimationFrame(updateConnections);
    const resizeObserver = new ResizeObserver(updateConnections);
    resizeObserver.observe(bracket);
    bracketMatchRefs.current.forEach(element => resizeObserver.observe(element));

    return () => {
      cancelAnimationFrame(frame);
      resizeObserver.disconnect();
    };
  }, [activeView, playoffDisplayView, sortedPlayoffRounds, readOnlyTournament?.matches]);

  const getPairDisplayName = (pair: TournamentPair) => `${pair.player1Name} / ${pair.player2Name || 'Pendiente'}`;

  const getSelectedPlayerName = (playerId: string) => {
    return players.find(player => player.id === playerId)?.name || 'Sin seleccionar';
  };

  const selectTournament = (id: string) => {
    setShowRegistrationReview(false);
    setShowGeneratedRegistrations(false);
    setSaveMessage('');
    setSelectedId(id);
    const tournament = tournaments.find(item => item.id === id);
    setDraft(tournament || createEmptyTournament());
    setZoneCount(Math.max(tournament?.zones.length || 1, 1));
  };

  const updateDraft = (changes: Partial<typeof draft>) => {
    setDraft(current => ({ ...current, ...changes }));
  };

  const isPlayerAlreadyInTournament = (playerId: string, ignoredPairId?: string) => {
    return draft.pairs.some(pair =>
      pair.id !== ignoredPairId &&
      (pair.player1Id === playerId || pair.player2Id === playerId)
    );
  };

  const addPair = async () => {
    const player1 = players.find(player => player.id === pairPlayer1);
    const player2 = pairPlayer2 ? players.find(player => player.id === pairPlayer2) : undefined;

    if (!player1) {
      alert('Selecciona al menos el jugador principal.');
      return;
    }

    if (player2 && player1.id === player2.id) {
      alert('Selecciona dos jugadores distintos.');
      return;
    }

    const alreadyAdded = isPlayerAlreadyInTournament(player1.id) || (player2 ? isPlayerAlreadyInTournament(player2.id) : false);

    if (alreadyAdded) {
      alert('Uno de los jugadores ya integra una pareja del torneo.');
      return;
    }

    const pair: TournamentPair = {
      id: crypto.randomUUID(),
      player1Id: player1.id,
      player1Name: player1.name,
      player2Id: player2?.id,
      player2Name: player2?.name
    };

    if (!await persistDraft({ ...draft, pairs: [...draft.pairs, pair] })) return;
    setPairPlayer1('');
    setPairPlayer2('');
  };

  const openPairSearch = (target: PairSearchTarget, pairId?: string) => {
    setPairSearchTarget(target);
    setCompletingPairId(pairId || null);
    setPairSearchTerm('');
    setPairSearchSubmittedTerm('');
  };

  const closePairSearch = () => {
    setPairSearchTarget(null);
    setCompletingPairId(null);
    setPairSearchTerm('');
    setPairSearchSubmittedTerm('');
  };

  const selectPairSearchPlayer = async (player: PlayerProfile) => {
    if ((pairSearchTarget === 'editPlayer1' || pairSearchTarget === 'editPlayer2') && completingPairId) {
      const pair = draft.pairs.find(item => item.id === completingPairId);

      if (!pair) return;

      const isEditingPlayer1 = pairSearchTarget === 'editPlayer1';
      const otherPlayerId = isEditingPlayer1 ? pair.player2Id : pair.player1Id;

      if (player.id === otherPlayerId) {
        alert('Selecciona dos jugadores distintos.');
        return;
      }

      if (isPlayerAlreadyInTournament(player.id, completingPairId)) {
        alert('Este jugador ya integra una pareja del torneo.');
        return;
      }

      if (!await persistDraft({
        ...draft,
        pairs: draft.pairs.map(item => {
          if (item.id !== completingPairId) return item;

          return isEditingPlayer1
            ? { ...item, player1Id: player.id, player1Name: player.name }
            : { ...item, player2Id: player.id, player2Name: player.name };
        })
      })) return;
      closePairSearch();
      return;
    }

    if (pairSearchTarget === 'complete' && completingPairId) {
      const pair = draft.pairs.find(item => item.id === completingPairId);

      if (!pair) return;

      if (pair.player1Id === player.id) {
        alert('Selecciona un jugador distinto al principal.');
        return;
      }

      if (isPlayerAlreadyInTournament(player.id, completingPairId)) {
        alert('Este jugador ya integra una pareja del torneo.');
        return;
      }

      if (!await persistDraft({
        ...draft,
        pairs: draft.pairs.map(item =>
          item.id === completingPairId
            ? { ...item, player2Id: player.id, player2Name: player.name }
            : item
        )
      })) return;
      closePairSearch();
      return;
    }

    if (pairSearchTarget === 'player1') {
      if (player.id === pairPlayer2) {
        alert('Selecciona un jugador distinto al compañero.');
        return;
      }
      setPairPlayer1(player.id);
    }

    if (pairSearchTarget === 'player2') {
      if (player.id === pairPlayer1) {
        alert('Selecciona un jugador distinto al principal.');
        return;
      }
      setPairPlayer2(player.id);
    }

    closePairSearch();
  };

  const getPairSearchResults = () => {
    const nameFilter = pairSearchSubmittedTerm.trim().toLowerCase();
    if (!nameFilter) return [];

    return players.filter(player => {
      const matchesName = player.name.toLowerCase().includes(nameFilter);
      if (!matchesName) return false;

      if (pairSearchTarget === 'player1') {
        return player.id !== pairPlayer2 && !isPlayerAlreadyInTournament(player.id);
      }

      if (pairSearchTarget === 'player2') {
        return player.id !== pairPlayer1 && !isPlayerAlreadyInTournament(player.id);
      }

      if (pairSearchTarget === 'editPlayer1' || pairSearchTarget === 'editPlayer2') {
        const pair = draft.pairs.find(item => item.id === completingPairId);
        const otherPlayerId = pairSearchTarget === 'editPlayer1' ? pair?.player2Id : pair?.player1Id;

        return player.id !== otherPlayerId &&
          !isPlayerAlreadyInTournament(player.id, completingPairId || undefined);
      }

      return player.id !== draft.pairs.find(pair => pair.id === completingPairId)?.player1Id &&
        !isPlayerAlreadyInTournament(player.id, completingPairId || undefined);
    });
  };

  const removePair = (pairId: string) => {
    updateDraft({
      pairs: draft.pairs.filter(pair => pair.id !== pairId),
      zones: draft.zones.map(zone => ({ ...zone, pairIds: zone.pairIds.filter(id => id !== pairId) })),
      matches: draft.matches.map(match => ({
        ...match,
        pair1Id: match.pair1Id === pairId ? undefined : match.pair1Id,
        pair2Id: match.pair2Id === pairId ? undefined : match.pair2Id,
        winnerPairId: match.winnerPairId === pairId ? undefined : match.winnerPairId
      }))
    });
  };

  const configureZones = () => {
    const nextZones: TournamentZone[] = Array.from({ length: zoneCount }, (_, index) => {
      const existing = draft.zones[index];
      return existing || { id: crypto.randomUUID(), name: `Zona ${index + 1}`, pairIds: [] };
    });

    updateDraft({ zones: nextZones });
    if (selectedZoneId && !nextZones.some(zone => zone.id === selectedZoneId)) {
      setSelectedZoneId(null);
    }
  };

  const assignPairToZone = (pairId: string, zoneId: string) => {
    updateDraft({
      zones: draft.zones.map(zone => ({
        ...zone,
        pairIds: zone.id === zoneId
          ? Array.from(new Set([...zone.pairIds, pairId]))
          : zone.pairIds.filter(id => id !== pairId)
      }))
    });
  };

  const removePairFromZone = (pairId: string, zoneId: string) => {
    updateDraft({
      zones: draft.zones.map(zone =>
        zone.id === zoneId
          ? { ...zone, pairIds: zone.pairIds.filter(id => id !== pairId) }
          : zone
      ),
      matches: draft.matches.map(match => {
        if (match.stage !== 'zone' || match.zoneId !== zoneId) return match;

        const updated = {
          ...match,
          pair1Id: match.pair1Id === pairId ? undefined : match.pair1Id,
          pair2Id: match.pair2Id === pairId ? undefined : match.pair2Id,
          winnerPairId: match.winnerPairId === pairId ? undefined : match.winnerPairId
        };

        return { ...updated, winnerPairId: getWinnerPairId(updated) };
      })
    });
  };

  const addRound = () => {
    const round: TournamentPlayoffRound = {
      id: crypto.randomUUID(),
      name: roundName.trim() || 'Play off',
      matchCount: Math.max(roundMatchCount, 1),
      order: draft.playoffRounds.length + 1
    };

    const roundMatches: TournamentMatch[] = Array.from({ length: round.matchCount }, () => ({
      id: crypto.randomUUID(),
      stage: 'playoff',
      roundId: round.id,
      sets: [emptySet(), emptySet(), emptySet()]
    }));

    updateDraft({
      playoffRounds: [...draft.playoffRounds, round],
      matches: [...draft.matches, ...roundMatches]
    });
  };

  const removeRound = (roundId: string) => {
    const round = draft.playoffRounds.find(item => item.id === roundId);
    const roundMatches = draft.matches.filter(match => match.stage === 'playoff' && match.roundId === roundId);

    if (!round) return;

    if (!confirm(`Seguro que quieres eliminar la ronda "${round.name}"?\n\nTambien se eliminaran sus ${roundMatches.length} partidos, horarios y resultados.`)) {
      return;
    }

    const playoffRounds = draft.playoffRounds
      .filter(item => item.id !== roundId)
      .sort((a, b) => a.order - b.order)
      .map((item, index) => ({ ...item, order: index + 1 }));

    updateDraft({
      playoffRounds,
      matches: draft.matches.filter(match => !(match.stage === 'playoff' && match.roundId === roundId))
    });
  };

  const updateRoundName = (roundId: string, name: string) => {
    updateDraft({
      playoffRounds: draft.playoffRounds.map(round =>
        round.id === roundId ? { ...round, name } : round
      )
    });
  };

  const addZoneMatch = (zoneId: string) => {
    updateDraft({
      matches: [
        ...draft.matches,
        {
          id: crypto.randomUUID(),
          stage: 'zone',
          zoneId,
          sets: [emptySet(), emptySet(), emptySet()]
        }
      ]
    });
  };

  const addScheduledZoneMatch = (zoneId: string) => {
    addZoneMatch(zoneId);
    setActiveView('schedule');
  };

  const updateMatch = (matchId: string, changes: Partial<TournamentMatch>) => {
    if (!isAdmin) return;
    if (isEmployee && ('pair1Label' in changes || 'pair2Label' in changes)) return;
    updateDraft({
      matches: draft.matches.map(match => {
        if (match.id !== matchId) return match;
        const updated = { ...match, ...changes };
        return { ...updated, winnerPairId: getWinnerPairId(updated) };
      })
    });
  };

  const updateSet = (match: TournamentMatch, setIndex: number, field: keyof TournamentSetScore, value: number) => {
    const sets = match.sets.map((set, index) =>
      index === setIndex ? { ...set, [field]: Math.max(value, 0) } : set
    );
    updateMatch(match.id, { sets });
  };

  const renderMatch = (match: TournamentMatch, allowedPairIds: string[]) => (
    <div key={match.id} className="border border-gray-200 rounded-lg p-4 space-y-3">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[620px]">
          <thead className="bg-gray-50">
            <tr>
              <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase">Pareja</th>
              <th className="px-3 py-2 text-center text-xs font-medium text-gray-500 uppercase">Set 1</th>
              <th className="px-3 py-2 text-center text-xs font-medium text-gray-500 uppercase">Set 2</th>
              <th className="px-3 py-2 text-center text-xs font-medium text-gray-500 uppercase">Set 3</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-200">
            <tr>
              <td className="px-3 py-2">
                <select
                  value={match.pair1Id || ''}
                  onChange={(event) => updateMatch(match.id, { pair1Id: event.target.value || undefined })}
                  disabled={!isAdmin}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2"
                >
                  <option value="">{tournamentMatchSideName({ ...match, pair1Id: undefined }, 1, id => pairNameById.get(id), 'Pareja 1')}</option>
                  {allowedPairIds.map(pairId => (
                    <option key={pairId} value={pairId}>{pairNameById.get(pairId)}</option>
                  ))}
                </select>
              </td>
              {match.sets.map((set, index) => (
                <td key={index} className="px-3 py-2">
                  <input
                    type="number"
                    min="0"
                    value={set.pair1Games}
                    onChange={(event) => updateSet(match, index, 'pair1Games', Number(event.target.value))}
                    disabled={!isAdmin}
                    className="w-full border border-gray-300 rounded px-2 py-1 text-center"
                  />
                </td>
              ))}
            </tr>
            <tr>
              <td className="px-3 py-2">
                <select
                  value={match.pair2Id || ''}
                  onChange={(event) => updateMatch(match.id, { pair2Id: event.target.value || undefined })}
                  disabled={!isAdmin}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2"
                >
                  <option value="">{tournamentMatchSideName({ ...match, pair2Id: undefined }, 2, id => pairNameById.get(id), 'Pareja 2')}</option>
                  {allowedPairIds.map(pairId => (
                    <option key={pairId} value={pairId}>{pairNameById.get(pairId)}</option>
                  ))}
                </select>
              </td>
              {match.sets.map((set, index) => (
                <td key={index} className="px-3 py-2">
                  <input
                    type="number"
                    min="0"
                    value={set.pair2Games}
                    onChange={(event) => updateSet(match, index, 'pair2Games', Number(event.target.value))}
                    disabled={!isAdmin}
                    className="w-full border border-gray-300 rounded px-2 py-1 text-center"
                  />
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>

      <div className="flex items-center justify-between text-sm">
        <span className="text-gray-600">
          {match.scheduledDate && match.scheduledTime
            ? `${match.scheduledDate} ${match.scheduledTime}`
            : 'Sin horario'} · Ganador: {match.winnerPairId ? pairNameById.get(match.winnerPairId) : 'Sin definir'}
        </span>
        {isAdmin && (
          <button
            onClick={() => updateDraft({ matches: draft.matches.filter(item => item.id !== match.id) })}
            className="text-red-600 hover:text-red-700"
          >
            Eliminar partido
          </button>
        )}
      </div>
    </div>
  );

  const renderPlayoffReferences = (match: TournamentMatch) => match.stage === 'playoff' && isAdmin && !isEmployee && (
    <div className="space-y-2 rounded-lg bg-blue-50 p-3">
      <p className="text-sm font-medium text-gray-800">Referencia del cruce</p>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {([1, 2] as const).map(side => (
          <label key={side} className="text-sm text-gray-700">
            Lado {side}
            <input
              type="text"
              value={(side === 1 ? match.pair1Label : match.pair2Label) || ''}
              onChange={event => updateMatch(match.id, side === 1
                ? { pair1Label: event.target.value } : { pair2Label: event.target.value })}
              placeholder={side === 1 ? 'Ej.: 1.º Zona A' : 'Ej.: Ganador Cuarto 2'}
              className="mt-1 w-full border border-gray-300 rounded-lg px-3 py-2"
            />
          </label>
        ))}
      </div>
      <p className="text-xs text-gray-600">Se muestra en las llaves, horarios y PDF hasta asignar la pareja real. La referencia queda guardada.</p>
    </div>
  );

  const renderScoreCard = (match: TournamentMatch, allowedPairIds: string[]) => (
    <div key={match.id} className="border border-gray-200 rounded-lg p-4 space-y-3">
      {renderPlayoffReferences(match)}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <select
          value={match.pair1Id || ''}
          onChange={(event) => updateMatch(match.id, { pair1Id: event.target.value || undefined })}
          disabled={!isAdmin}
          className="border border-gray-300 rounded-lg px-3 py-2"
        >
          <option value="">{tournamentMatchSideName({ ...match, pair1Id: undefined }, 1, id => pairNameById.get(id), 'Pareja 1')}</option>
          {allowedPairIds.map(pairId => (
            <option key={pairId} value={pairId}>{pairNameById.get(pairId)}</option>
          ))}
        </select>
        <select
          value={match.pair2Id || ''}
          onChange={(event) => updateMatch(match.id, { pair2Id: event.target.value || undefined })}
          disabled={!isAdmin}
          className="border border-gray-300 rounded-lg px-3 py-2"
        >
          <option value="">{tournamentMatchSideName({ ...match, pair2Id: undefined }, 2, id => pairNameById.get(id), 'Pareja 2')}</option>
          {allowedPairIds.map(pairId => (
            <option key={pairId} value={pairId}>{pairNameById.get(pairId)}</option>
          ))}
        </select>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        {match.sets.map((set, index) => (
          <div key={index} className="bg-gray-50 rounded-lg p-2">
            <p className="text-xs font-medium text-gray-500 mb-2">Set {index + 1}</p>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min="0"
                value={set.pair1Games}
                onChange={(event) => updateSet(match, index, 'pair1Games', Number(event.target.value))}
                disabled={!isAdmin}
                className="w-full min-w-14 border border-gray-300 rounded px-2 py-1 text-center"
              />
              <span className="text-gray-400">-</span>
              <input
                type="number"
                min="0"
                value={set.pair2Games}
                onChange={(event) => updateSet(match, index, 'pair2Games', Number(event.target.value))}
                disabled={!isAdmin}
                className="w-full min-w-14 border border-gray-300 rounded px-2 py-1 text-center"
              />
            </div>
          </div>
        ))}
      </div>

      <div className="flex items-center justify-between text-sm">
        <span className="text-gray-600">
          {match.scheduledDate && match.scheduledTime
            ? `${match.scheduledDate} ${match.scheduledTime}`
            : 'Sin horario'} · Ganador: {match.winnerPairId ? pairNameById.get(match.winnerPairId) : 'Sin definir'}
        </span>
        {isAdmin && (
          <button
            onClick={() => updateDraft({ matches: draft.matches.filter(item => item.id !== match.id) })}
            className="text-red-600 hover:text-red-700"
          >
            Eliminar partido
          </button>
        )}
      </div>
    </div>
  );

  const renderZoneCard = (zone: TournamentZone) => {
    const zoneMatches = tournament.matches.filter(match => match.stage === 'zone' && match.zoneId === zone.id);
    const completedMatches = zoneMatches.filter(match => match.winnerPairId).length;

    return (
      <button
        key={zone.id}
        onClick={() => setSelectedZoneId(zone.id)}
        className="p-4 rounded-lg border-2 border-green-200 bg-green-50 hover:bg-green-100 text-left transition-all"
      >
        <div className="flex items-center justify-between gap-3 mb-3">
          <h4 className="font-bold text-lg text-gray-900">{zone.name}</h4>
          <span className="text-xs text-green-700 bg-green-100 border border-green-200 rounded-full px-2 py-1">
            {zone.pairIds.length} parejas
          </span>
        </div>

        <div className="space-y-2 mb-4">
          {zone.pairIds.length === 0 ? (
            <p className="text-sm text-gray-500">Sin parejas asignadas</p>
          ) : (
            zone.pairIds.map(pairId => (
              <div key={pairId} className="text-sm text-gray-700 bg-white border border-green-100 rounded px-3 py-2">
                {pairNameById.get(pairId)}
              </div>
            ))
          )}
        </div>

        <div className="flex items-center justify-between text-xs">
          <span className="text-gray-600">{zoneMatches.length} partidos</span>
          <span className="text-green-700 font-medium">{completedMatches} con resultado</span>
        </div>
      </button>
    );
  };

  const renderScheduleMatch = (match: TournamentMatch, allowedPairIds: string[]) => (
    <div key={match.id} className="border border-gray-200 rounded-lg p-4 space-y-3">
      {renderPlayoffReferences(match)}
      <div className="grid grid-cols-1 lg:grid-cols-[1fr_1fr_150px_130px] gap-3">
        <select
          value={match.pair1Id || ''}
          onChange={(event) => updateMatch(match.id, { pair1Id: event.target.value || undefined })}
          disabled={!isAdmin}
          className="border border-gray-300 rounded-lg px-3 py-2"
        >
          <option value="">{tournamentMatchSideName({ ...match, pair1Id: undefined }, 1, id => pairNameById.get(id), 'Pareja 1')}</option>
          {allowedPairIds.map(pairId => (
            <option key={pairId} value={pairId}>{pairNameById.get(pairId)}</option>
          ))}
        </select>
        <select
          value={match.pair2Id || ''}
          onChange={(event) => updateMatch(match.id, { pair2Id: event.target.value || undefined })}
          disabled={!isAdmin}
          className="border border-gray-300 rounded-lg px-3 py-2"
        >
          <option value="">{tournamentMatchSideName({ ...match, pair2Id: undefined }, 2, id => pairNameById.get(id), 'Pareja 2')}</option>
          {allowedPairIds.map(pairId => (
            <option key={pairId} value={pairId}>{pairNameById.get(pairId)}</option>
          ))}
        </select>
        <input
          type="date"
          value={match.scheduledDate || ''}
          onChange={(event) => updateMatch(match.id, { scheduledDate: event.target.value })}
          disabled={!isAdmin}
          className="border border-gray-300 rounded-lg px-3 py-2"
        />
        <input
          type="time"
          value={match.scheduledTime || ''}
          onChange={(event) => updateMatch(match.id, { scheduledTime: event.target.value })}
          disabled={!isAdmin}
          className="border border-gray-300 rounded-lg px-3 py-2"
        />
      </div>
      <div className="text-sm text-gray-600">
        Resultado: {match.sets.map(set => `${set.pair1Games}-${set.pair2Games}`).join(' / ')}
      </div>
    </div>
  );

  if (!isAdmin && activeTournaments.length === 0) {
    return (
      <div className="bg-white rounded-xl border border-gray-200 p-8 text-center">
        <Trophy className="w-12 h-12 text-gray-400 mx-auto mb-4" />
        <h2 className="text-xl font-semibold text-gray-900">No hay torneo activo</h2>
        <p className="text-gray-600 mt-2">Cuando haya un torneo activo vas a poder verlo aca.</p>
      </div>
    );
  }

  const tournament = readOnlyTournament;
  if (!tournament) return null;
  const exportReport = async (print: boolean) => {
    if(preparingReport || !reportSections.length) return;
    setPreparingReport(true);setReportError('');
    try { await exportTournamentReport(tournament,{brand:{name:complexName,logo:complexLogo},sections:reportSections},print); setShowReportOptions(false); }
    catch(error) { setReportError(error instanceof Error ? error.message : 'No se pudo generar el reporte del torneo.'); }
    finally {setPreparingReport(false);}
  };

  const unassignedZonePairs = tournament.pairs.filter(pair =>
    !tournament.zones.some(zone => zone.pairIds.includes(pair.id))
  );
  const getMatchZoneName = (match: TournamentMatch) => {
    if (match.stage === 'zone') {
      return tournament.zones.find(zone => zone.id === match.zoneId)?.name || 'Zona';
    }

    const roundName = tournament.playoffRounds.find(round => round.id === match.roundId)?.name;
    return roundName || 'Sin ronda';
  };
  const getMatchPairsName = (match: TournamentMatch) => {
    return `${tournamentMatchSideName(match, 1, id => pairNameById.get(id), 'Pareja 1 pendiente')} vs ${tournamentMatchSideName(match, 2, id => pairNameById.get(id), 'Pareja 2 pendiente')}`;
  };
  const scheduledMatches = tournament.matches
    .slice()
    .sort((a, b) => {
      const dateA = a.scheduledDate || '9999-12-31';
      const dateB = b.scheduledDate || '9999-12-31';
      const dateComparison = dateA.localeCompare(dateB);

      if (dateComparison !== 0) return dateComparison;

      const timeA = a.scheduledTime || '99:99';
      const timeB = b.scheduledTime || '99:99';
      return timeA.localeCompare(timeB);
    });

  const tabs = [
    { id: 'pairs' as const, label: 'Parejas', count: tournament.pairs.length },
    { id: 'zones' as const, label: 'Zonas y resultados', count: tournament.zones.length },
    { id: 'schedule' as const, label: 'Horarios', count: tournament.matches.filter(match => match.scheduledDate || match.scheduledTime).length },
    { id: 'playoff' as const, label: 'Play off', count: tournament.playoffRounds.length }
  ];
  const pairSearchResults = getPairSearchResults();
  const renderBracketMatch = (match: TournamentMatch, matchIndex: number) => {
    const pair1Name = tournamentMatchSideName(match, 1, id => pairNameById.get(id), 'Por definir');
    const pair2Name = tournamentMatchSideName(match, 2, id => pairNameById.get(id), 'Por definir');
    const pair1Score = match.sets.filter(set => set.pair1Games > set.pair2Games).length;
    const pair2Score = match.sets.filter(set => set.pair2Games > set.pair1Games).length;
    const scoreGridColumns = `minmax(0, 1fr) repeat(${match.sets.length}, 1.75rem) 2rem`;

    return (
      <div
        key={match.id}
        ref={element => {
          if (element) bracketMatchRefs.current.set(match.id, element);
          else bracketMatchRefs.current.delete(match.id);
        }}
        className="relative z-10 w-[calc(100vw-3.5rem)] max-w-72 flex-shrink-0"
      >
        <div className="overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
          <div className="flex items-center justify-between border-b border-gray-100 bg-gray-50 px-3 py-1.5 text-xs text-gray-500">
            <span>Partido {matchIndex + 1}</span>
            <span>
              {match.scheduledDate ? formatShortDate(match.scheduledDate) : ''}
              {match.scheduledDate && match.scheduledTime ? ' · ' : ''}
              {match.scheduledTime || ''}
            </span>
          </div>
          <div
            className="grid items-center gap-1 border-b border-gray-100 bg-gray-50 px-3 py-1 text-center text-[10px] font-medium uppercase tracking-wide text-gray-500"
            style={{ gridTemplateColumns: scoreGridColumns }}
            aria-hidden="true"
          >
            <span className="text-left">Pareja</span>
            {match.sets.map((_, setIndex) => (
              <span key={setIndex}>S{setIndex + 1}</span>
            ))}
            <span>SG</span>
          </div>
          {[
            {
              id: match.pair1Id,
              name: pair1Name,
              score: pair1Score,
              setScores: match.sets.map(set => set.pair1Games)
            },
            {
              id: match.pair2Id,
              name: pair2Name,
              score: pair2Score,
              setScores: match.sets.map(set => set.pair2Games)
            }
          ].map((pair, index) => {
            const isWinner = Boolean(pair.id && pair.id === match.winnerPairId);
            return (
              <div
                key={`${match.id}-${index}`}
                className={`grid items-center gap-1 px-3 py-2 text-sm ${
                  index === 0 ? 'border-b border-gray-100' : ''
                } ${isWinner ? 'bg-green-50 font-semibold text-green-800' : 'text-gray-700'}`}
                style={{ gridTemplateColumns: scoreGridColumns }}
              >
                <span
                  className="min-w-0 whitespace-normal break-words pr-1 leading-tight"
                  title={pair.name || 'Por definir'}
                >
                  {pair.name || 'Por definir'}
                </span>
                {pair.setScores.map((games, setIndex) => (
                  <span
                    key={setIndex}
                    className="text-center tabular-nums"
                    aria-label={`Set ${setIndex + 1}: ${games}`}
                  >
                    {games}
                  </span>
                ))}
                <span
                  className={`flex h-6 w-7 items-center justify-center justify-self-center rounded tabular-nums ${
                  isWinner ? 'bg-green-600 text-white' : 'bg-gray-100 text-gray-600'
                }`}
                  aria-label={`${pair.score} sets ganados`}
                >
                  {pair.score}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <fieldset disabled={saving} className="min-w-0 space-y-6">
      {showReportOptions && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={event=>{if(event.target===event.currentTarget && !preparingReport) setShowReportOptions(false);}} onKeyDown={event=>{if(event.key==='Escape' && !preparingReport) setShowReportOptions(false);}}>
        <div role="dialog" aria-modal="true" aria-labelledby="tournament-report-title" className="max-h-[90vh] w-full max-w-lg space-y-5 overflow-y-auto rounded-xl bg-white p-6 shadow-xl">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h3 id="tournament-report-title" className="text-xl font-bold text-gray-900">Imprimir o exportar torneo</h3>
              <p className="mt-1 text-sm font-medium text-gray-600">{tournament.name}</p>
            </div>
            <button type="button" autoFocus disabled={preparingReport} onClick={()=>setShowReportOptions(false)} aria-label="Cerrar opciones del reporte" className="rounded-lg p-1 text-gray-500 hover:bg-gray-100 disabled:opacity-50"><X className="h-5 w-5" /></button>
          </div>
          <fieldset disabled={preparingReport} className="space-y-3">
            <legend className="mb-3 text-sm font-medium text-gray-700">Elegí qué secciones incluir</legend>
            <label className="flex cursor-pointer items-center gap-3 rounded-lg bg-green-50 p-3 text-sm font-semibold text-gray-900">
              <input type="checkbox" checked={reportSections.length===tournamentReportChoices.length} ref={element=>{if(element) element.indeterminate=reportSections.length>0 && reportSections.length<tournamentReportChoices.length;}} onChange={event=>setReportSections(event.target.checked ? tournamentReportChoices.map(choice=>choice.id) : [])} className="h-4 w-4 accent-green-600" />Todas las secciones
            </label>
            {tournamentReportChoices.map(choice=><label key={choice.id} className="flex cursor-pointer items-center gap-3 rounded-lg border border-gray-200 p-3 text-sm text-gray-800">
              <input type="checkbox" checked={reportSections.includes(choice.id)} onChange={event=>{const checked=event.target.checked;setReportSections(previous=>checked ? [...previous,choice.id] : previous.filter(id=>id!==choice.id));}} className="h-4 w-4 accent-green-600" />{choice.label}
            </label>)}
          </fieldset>
          {!reportSections.length && <p className="text-sm text-amber-800">Seleccioná al menos una sección para imprimir o exportar.</p>}
          {reportError && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{reportError}</p>}
          {preparingReport && <p role="status" className="text-sm text-gray-600">Preparando reporte...</p>}
          <div className="flex flex-wrap justify-end gap-2 border-t border-gray-100 pt-4">
            <button type="button" disabled={preparingReport} onClick={()=>setShowReportOptions(false)} className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50">Cancelar</button>
            <button type="button" disabled={preparingReport || !reportSections.length} onClick={()=>void exportReport(true)} className="inline-flex items-center gap-2 rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"><Printer className="h-4 w-4" />Imprimir</button>
            <button type="button" disabled={preparingReport || !reportSections.length} onClick={()=>void exportReport(false)} className="inline-flex items-center gap-2 rounded-lg bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-50"><FileDown className="h-4 w-4" />Exportar a PDF</button>
          </div>
        </div>
      </div>}
      {isAdmin && <p role="status" className="text-sm text-gray-600">{saveMessage || "Los jugadores se guardan al agregar la pareja a la lista."}</p>}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-gray-900">Torneos</h2>
          <p className="text-gray-600">
            {isAdmin ? 'Gestion de parejas, zonas, play off y resultados' : 'Datos del torneo activo'}
          </p>
        </div>

        {isAdmin && (
          <div className="flex flex-wrap gap-2">
            <select
              value={selectedId}
              onChange={(event) => selectTournament(event.target.value)}
              className="h-10 shrink-0 rounded-lg border border-gray-300 px-3 py-0 text-base leading-normal"
            >
              <option value="new">Nuevo torneo</option>
              {tournaments.map(item => (
                <option key={item.id} value={item.id}>{item.name}</option>
              ))}
            </select>
            <button
              onClick={() => void persistDraft(draft)}
              className="inline-flex h-10 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-transparent bg-green-600 px-4 py-0 text-base font-normal leading-normal text-white hover:bg-green-700"
            >
              <Save className="w-4 h-4" />
              Guardar
            </button>
            {draft.id && canDelete && (
              <ActionButton permission="tournaments.delete"
                onClick={() => onDelete(draft.id!)}
                className="inline-flex h-10 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-transparent bg-red-600 px-4 py-0 text-base font-normal leading-normal text-white hover:bg-red-700"
              >
                <Trash2 className="w-4 h-4" />
                Eliminar
              </ActionButton>
            )}
            <TournamentAgenda tournaments={tournaments} />
          </div>
        )}
        {!isAdmin && canDelete && playerTournament && <ActionButton permission="tournaments.delete" onClick={() => onDelete(playerTournament.id)} className="rounded-lg bg-red-600 px-4 py-2 text-white hover:bg-red-700">Eliminar torneo</ActionButton>}
        {!isAdmin && isEmployee && <TournamentAgenda tournaments={tournaments} />}
        {!isAdmin && activeTournaments.length > 1 && (
          <div>
            <label htmlFor="active-tournament" className="block text-sm font-medium text-gray-700 mb-1">
              Torneo
            </label>
            <select
              id="active-tournament"
              value={playerTournament?.id || ''}
              onChange={(event) => setSelectedId(event.target.value)}
              className="min-w-64 border border-gray-300 rounded-lg px-3 py-2 bg-white"
            >
              {activeTournaments.map(item => (
                <option key={item.id} value={item.id}>{item.name}</option>
              ))}
            </select>
          </div>
        )}
      </div>

      <div className="bg-white rounded-xl border border-gray-200 p-5 space-y-4">
        <div className="flex flex-wrap xl:flex-nowrap items-end gap-2">
          <div className="min-w-40 flex-1 xl:min-w-0 xl:basis-40">
            <label htmlFor="tournament-name" className="block text-sm font-medium text-gray-700 mb-1">Nombre del torneo</label>
            <input
              id="tournament-name"
              value={tournament.name}
              onChange={(event) => updateDraft({ name: event.target.value })}
              disabled={!isAdmin}
              className="h-11 w-full border border-gray-300 rounded-lg px-3 py-2"
            />
          </div>
          {isAdmin && <div className="w-28 shrink-0">
            <label htmlFor="tournament-registration-fee" className="block text-sm font-medium text-gray-700 mb-1">Importe por jugador</label>
            <input id="tournament-registration-fee" type="number" min="0" step="0.01" value={draft.registrationFee ?? 0}
              disabled={!registrationBillingAvailable}
              onChange={event => updateDraft({ registrationFee: Number(event.target.value) })}
              className="h-11 w-full border border-gray-300 rounded-lg px-3 py-2" />
          </div>}
          <label className="flex h-11 items-center gap-3 whitespace-nowrap bg-gray-50 border border-gray-200 rounded-lg px-4 py-2">
            <input
              type="checkbox"
              checked={tournament.isActive}
              onChange={(event) => updateDraft({ isActive: event.target.checked })}
              disabled={!isAdmin}
              className="w-4 h-4"
            />
            <span className="font-medium text-gray-800">Torneo activo</span>
          </label>
          {isAdmin && (hasRegistrations || (registrationBillingAvailable && onGenerateRegistrations)) && <button type="button" onClick={() => { setSaveMessage(''); if (hasRegistrations) setShowGeneratedRegistrations(true); else setShowRegistrationReview(true); }}
            disabled={!hasRegistrations && (!registrationPreview.validFee || !registrationPreview.pending.length)}
            className={`inline-flex h-11 items-center justify-center whitespace-nowrap rounded-lg px-4 py-2 font-medium text-white disabled:opacity-50 ${hasRegistrations ? 'bg-green-600 hover:bg-green-700' : 'bg-blue-600 hover:bg-blue-700'}`}>
            {hasRegistrations ? 'Inscripciones generadas' : 'Generar inscripciones'}
          </button>}
          <button type="button" onClick={()=>{setReportError('');setShowReportOptions(true);}} className="inline-flex h-11 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"><Printer className="h-4 w-4" />Imprimir / PDF</button>
        </div>

      {isAdmin && <section className="space-y-4" aria-label="Inscripciones del torneo">
        <p className="text-sm text-gray-700">{registrationPreview.pending.length} por generar · {registrationPreview.alreadyGenerated} ya generadas en la lista actual · Total a generar: <strong>{formatCurrency(registrationPreview.total)}</strong></p>
        {!registrationBillingAvailable ? <p className="text-sm text-amber-800">La generación de inscripciones todavía no está habilitada en la base conectada. Podés seguir gestionando los jugadores y las parejas.</p> : !onGenerateRegistrations && <p className="text-sm text-amber-800">Necesitás permiso para registrar ventas para generar las inscripciones.</p>}
      </section>}
      </div>

      <div className="bg-white rounded-xl border border-gray-200 p-2">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
          {tabs.map(tab => (
            <button
              key={tab.id}
              onClick={() => setActiveView(tab.id)}
              className={`flex items-center justify-between px-4 py-3 rounded-lg font-medium transition-colors ${
                activeView === tab.id
                  ? 'bg-green-100 text-green-700'
                  : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'
              }`}
            >
              <span>{tab.label}</span>
              <span className={`text-xs rounded-full px-2 py-1 ${
                activeView === tab.id ? 'bg-green-200 text-green-800' : 'bg-gray-100 text-gray-600'
              }`}>
                {tab.count}
              </span>
            </button>
          ))}
        </div>
      </div>

      {activeView === 'pairs' && (
        <section className="bg-white rounded-xl border border-gray-200 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-lg font-semibold text-gray-900">Parejas</h3>
            <span className="text-sm text-gray-500">{tournament.pairs.length} parejas</span>
          </div>

          {isAdmin && (
            <div className="grid grid-cols-1 md:grid-cols-[1fr_1fr_auto] gap-2">
              <div className="flex items-center gap-2 border border-gray-300 rounded-lg px-3 py-2">
                <User className="w-4 h-4 text-gray-400 flex-shrink-0" />
                <span className="text-sm text-gray-700 flex-1 truncate">{pairPlayer1 ? getSelectedPlayerName(pairPlayer1) : 'Jugador principal'}</span>
                <button
                  type="button"
                  onClick={() => openPairSearch('player1')}
                  className="inline-flex items-center gap-1 text-sm text-blue-600 hover:text-blue-700 font-medium"
                >
                  <Search className="w-4 h-4" />
                  Buscar
                </button>
              </div>
              <div className="flex items-center gap-2 border border-gray-300 rounded-lg px-3 py-2">
                <User className="w-4 h-4 text-gray-400 flex-shrink-0" />
                <span className="text-sm text-gray-700 flex-1 truncate">{pairPlayer2 ? getSelectedPlayerName(pairPlayer2) : 'Companero pendiente'}</span>
                {pairPlayer2 && (
                  <button
                    type="button"
                    onClick={() => setPairPlayer2('')}
                    className="text-gray-400 hover:text-gray-600"
                    aria-label="Quitar companero"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => openPairSearch('player2')}
                  className="inline-flex items-center gap-1 text-sm text-blue-600 hover:text-blue-700 font-medium"
                >
                  <Search className="w-4 h-4" />
                  Buscar
                </button>
              </div>
              <button onClick={addPair} className="flex items-center justify-center gap-2 bg-blue-600 text-white px-4 py-2 rounded-lg hover:bg-blue-700">
                <Plus className="w-4 h-4" />
                Agregar
              </button>
            </div>
          )}

          <div className="space-y-2">
            {tournament.pairs.map(pair => (
              <div key={pair.id} className="flex items-center justify-between border border-gray-200 rounded-lg px-3 py-2">
                <div className="flex items-center gap-2">
                  <Users className="w-4 h-4 text-green-600" />
                  <span className="text-sm font-medium">{getPairDisplayName(pair)}</span>
                  {!pair.player2Id && (
                    <span className="text-xs bg-yellow-50 text-yellow-700 border border-yellow-200 rounded-full px-2 py-1">
                      Cupo reservado
                    </span>
                  )}
                </div>
                {isAdmin && (
                  <div className="flex flex-wrap items-center justify-end gap-3">
                    <button
                      type="button"
                      onClick={() => openPairSearch('editPlayer1', pair.id)}
                      className="inline-flex items-center gap-1 text-sm text-blue-600 hover:text-blue-700 font-medium"
                    >
                      <Search className="w-4 h-4" />
                      Cambiar principal
                    </button>
                    {pair.player2Id && (
                      <button
                        type="button"
                        onClick={() => openPairSearch('editPlayer2', pair.id)}
                        className="inline-flex items-center gap-1 text-sm text-blue-600 hover:text-blue-700 font-medium"
                      >
                        <Search className="w-4 h-4" />
                        Cambiar companero
                      </button>
                    )}
                    {!pair.player2Id && (
                      <button
                        onClick={() => openPairSearch('complete', pair.id)}
                        className="inline-flex items-center gap-1 text-sm text-blue-600 hover:text-blue-700 font-medium"
                      >
                        <Search className="w-4 h-4" />
                        Completar
                      </button>
                    )}
                    <button onClick={() => removePair(pair.id)} className="text-red-600 hover:text-red-700">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {activeView === 'zones' && (
        <section className="bg-white rounded-xl border border-gray-200 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-lg font-semibold text-gray-900">
                {selectedZoneId ? tournament.zones.find(zone => zone.id === selectedZoneId)?.name || 'Zona' : 'Zonas y resultados'}
              </h3>
              <p className="text-sm text-gray-500">
                {selectedZoneId ? 'Resultados de la zona seleccionada' : 'Selecciona una zona para ver y cargar sus resultados'}
              </p>
            </div>
            <span className="text-sm text-gray-500">{tournament.zones.length} zonas</span>
          </div>

          {isAdmin && !selectedZoneId && (
            <div className="flex flex-wrap gap-2">
              <input
                type="number"
                min="1"
                value={zoneCount}
                onChange={(event) => setZoneCount(Number(event.target.value))}
                className="w-32 border border-gray-300 rounded-lg px-3 py-2"
              />
              <button onClick={configureZones} className="bg-blue-600 text-white px-4 py-2 rounded-lg hover:bg-blue-700">
                Configurar zonas
              </button>
            </div>
          )}

          {!selectedZoneId ? (
            tournament.zones.length === 0 ? (
              <div className="text-sm text-gray-500 bg-gray-50 rounded-lg p-4">
                Todavia no hay zonas configuradas.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {tournament.zones.map(zone => renderZoneCard(zone))}
              </div>
            )
          ) : (
            <div className="space-y-4">
              <button
                onClick={() => setSelectedZoneId(null)}
                className="text-sm text-blue-600 hover:text-blue-700 font-medium"
              >
                Volver a zonas
              </button>

              {tournament.zones
                .filter(zone => zone.id === selectedZoneId)
                .map(zone => (
                  !isAdmin ? (
                    <div key={zone.id} className="space-y-3">
                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                        {tournament.matches
                          .filter(match => match.stage === 'zone' && match.zoneId === zone.id)
                          .map(match => renderScoreCard(match, zone.pairIds))}
                      </div>
                    </div>
                  ) : (
                  <div key={zone.id} className="border border-gray-200 rounded-lg p-4 space-y-3">
                    <input
                      value={zone.name}
                      onChange={(event) => updateDraft({
                        zones: draft.zones.map(item => item.id === zone.id ? { ...item, name: event.target.value } : item)
                      })}
                      disabled={!isAdmin}
                      className="font-medium border border-gray-300 rounded-lg px-3 py-2 w-full"
                    />

                    {isAdmin && (
                      <select
                        value=""
                        onChange={(event) => event.target.value && assignPairToZone(event.target.value, zone.id)}
                        className="border border-gray-300 rounded-lg px-3 py-2 w-full"
                      >
                        <option value="">Agregar pareja a esta zona</option>
                        {unassignedZonePairs.length === 0 && (
                          <option value="" disabled>No quedan parejas sin zona</option>
                        )}
                        {unassignedZonePairs.map(pair => (
                          <option key={pair.id} value={pair.id}>{pairNameById.get(pair.id)}</option>
                        ))}
                      </select>
                    )}

                    <div className="flex flex-wrap gap-2">
                      {zone.pairIds.map(pairId => (
                        <span key={pairId} className="inline-flex items-center gap-2 bg-green-50 text-green-700 border border-green-200 rounded-full px-3 py-1 text-sm">
                          {pairNameById.get(pairId)}
                          {isAdmin && (
                            <button
                              type="button"
                              onClick={() => removePairFromZone(pairId, zone.id)}
                              className="text-green-700 hover:text-red-600"
                              aria-label="Quitar pareja de la zona"
                              title="Quitar pareja de la zona"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </span>
                      ))}
                    </div>

                    {isAdmin && (
                      <button onClick={() => addScheduledZoneMatch(zone.id)} className="text-sm text-blue-600 hover:text-blue-700">
                        Agregar partido de zona
                      </button>
                    )}

                    {tournament.matches.filter(match => match.stage === 'zone' && match.zoneId === zone.id).length === 0 ? (
                      <div className="text-sm text-gray-500 bg-gray-50 rounded-lg p-4">
                        No hay partidos cargados para esta zona.
                      </div>
                    ) : (
                      tournament.matches
                        .filter(match => match.stage === 'zone' && match.zoneId === zone.id)
                        .map(match => renderMatch(match, zone.pairIds))
                    )}
                  </div>
                  )
                ))}
            </div>
          )}
        </section>
      )}

      {activeView === 'schedule' && (
        <section className="bg-white rounded-xl border border-gray-200 p-5 space-y-6">
          <div className="flex items-center justify-between">
            <h3 className="text-lg font-semibold text-gray-900">Horarios de partidos</h3>
            <span className="text-sm text-gray-500">{tournament.matches.length} partidos</span>
          </div>

          {!isAdmin ? (
            scheduledMatches.length === 0 ? (
              <div className="text-sm text-gray-500 bg-gray-50 rounded-lg p-4">
                No hay partidos cargados para este torneo.
              </div>
            ) : (
              <div className="overflow-x-auto border border-gray-200 rounded-lg">
                <table className="w-full table-auto">
                  <thead className="bg-gray-50">
                    <tr>
                      <th className="w-px whitespace-nowrap px-3 py-3 text-left text-xs font-semibold text-gray-600 uppercase">Zona</th>
                      <th className="px-4 py-3 text-left text-xs font-semibold text-gray-600 uppercase">Parejas</th>
                      <th className="w-px whitespace-nowrap px-3 py-3 text-left text-xs font-semibold text-gray-600 uppercase">Fecha</th>
                      <th className="w-px whitespace-nowrap px-3 py-3 text-left text-xs font-semibold text-gray-600 uppercase">Hora</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-200 bg-white">
                    {scheduledMatches.map(match => (
                      <tr key={match.id} className="hover:bg-gray-50">
                        <td className="whitespace-nowrap px-3 py-3 text-sm font-medium text-gray-900">{getMatchZoneName(match)}</td>
                        <td className="px-4 py-3 text-sm text-gray-700">{getMatchPairsName(match)}</td>
                        <td className="whitespace-nowrap px-3 py-3 text-sm text-gray-700">
                          {match.scheduledDate ? formatShortDate(match.scheduledDate) : 'Sin fecha'}
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 text-sm text-gray-700">{match.scheduledTime || 'Sin hora'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : (
            <div className="space-y-5">
            <div className="border border-gray-200 rounded-lg p-4 space-y-4">
              <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
                <div>
                  <h4 className="font-semibold text-gray-800">Partidos de zona</h4>
                  <p className="text-sm text-gray-500">Selecciona la zona, las parejas de esa zona y el dia y horario.</p>
                </div>
              </div>

              {tournament.zones.length === 0 ? (
                <div className="text-sm text-gray-500 bg-gray-50 rounded-lg p-4">
                  Configura las zonas antes de programar partidos de zona.
                </div>
              ) : (
                <div className="space-y-4">
                  {tournament.zones.map(zone => (
                    <div key={zone.id} className="space-y-3">
                      <div className="flex items-center justify-between">
                        <h5 className="font-medium text-gray-800">{zone.name}</h5>
                        {isAdmin && (
                          <button
                            onClick={() => addZoneMatch(zone.id)}
                            className="text-sm bg-blue-600 text-white px-3 py-2 rounded-lg hover:bg-blue-700"
                          >
                            Agregar partido
                          </button>
                        )}
                      </div>

                      {tournament.matches.filter(match => match.stage === 'zone' && match.zoneId === zone.id).length === 0 ? (
                        <div className="text-sm text-gray-500 bg-gray-50 rounded-lg p-3">No hay partidos programados en esta zona.</div>
                      ) : (
                        tournament.matches
                          .filter(match => match.stage === 'zone' && match.zoneId === zone.id)
                          .map(match => renderScheduleMatch(match, zone.pairIds))
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="border border-gray-200 rounded-lg p-4 space-y-4">
              <div>
                <h4 className="font-semibold text-gray-800">Instancias de play off</h4>
                <p className="text-sm text-gray-500">Puedes dejar parejas vacias y cargar solo fecha y hora hasta conocer los clasificados.</p>
              </div>

              {tournament.playoffRounds.length === 0 ? (
                <div className="text-sm text-gray-500 bg-gray-50 rounded-lg p-4">
                  Configura las instancias de play off antes de programar sus horarios.
                </div>
              ) : (
                <div className="space-y-5">
                  {tournament.playoffRounds
                    .slice()
                    .sort((a, b) => a.order - b.order)
                    .map(round => (
                      <div key={round.id} className="space-y-3">
                        <h5 className="font-medium text-gray-800">{round.name}</h5>
                        <div className="space-y-3">
                          {tournament.matches
                            .filter(match => match.stage === 'playoff' && match.roundId === round.id)
                            .map(match => renderScheduleMatch(match, tournament.pairs.map(pair => pair.id)))}
                        </div>
                      </div>
                    ))}
                </div>
              )}
            </div>
          </div>
          )}
        </section>
      )}

      {activeView === 'playoff' && (
      <section className="min-w-0 max-w-full overflow-hidden bg-white rounded-xl border border-gray-200 p-5 space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="text-lg font-semibold text-gray-900">Play off</h3>
            <span className="text-sm text-gray-500">{tournament.playoffRounds.length} rondas</span>
          </div>
          <div className="inline-flex w-fit rounded-lg border border-gray-200 bg-gray-50 p-1" role="group" aria-label="Vista de play off">
            <button
              type="button"
              onClick={() => setPlayoffDisplayView('matches')}
              className={`inline-flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium transition-colors ${
                playoffDisplayView === 'matches'
                  ? 'bg-white text-blue-700 shadow-sm'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              <List className="h-4 w-4" />
              Partidos
            </button>
            <button
              type="button"
              onClick={() => setPlayoffDisplayView('bracket')}
              className={`inline-flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium transition-colors ${
                playoffDisplayView === 'bracket'
                  ? 'bg-white text-blue-700 shadow-sm'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              <GitBranch className="h-4 w-4" />
              Llaves
            </button>
          </div>
        </div>

        {isAdmin && (
          <div className="grid grid-cols-1 md:grid-cols-[1fr_160px_auto] gap-2">
            <input value={roundName} onChange={(event) => setRoundName(event.target.value)} className="border border-gray-300 rounded-lg px-3 py-2" />
            <input type="number" min="1" value={roundMatchCount} onChange={(event) => setRoundMatchCount(Number(event.target.value))} className="border border-gray-300 rounded-lg px-3 py-2" />
            <button onClick={addRound} className="bg-blue-600 text-white px-4 py-2 rounded-lg hover:bg-blue-700">Agregar ronda</button>
          </div>
        )}

        {playoffDisplayView === 'matches' ? (
        <div className="space-y-5">
          {sortedPlayoffRounds
            .map(round => (
              <div key={round.id} className="space-y-3">
                <div className="flex items-center justify-between gap-3">
                  {isAdmin ? (
                    <div className="flex flex-col sm:flex-row sm:items-center gap-2 min-w-0">
                      <input
                        value={round.name}
                        onChange={(event) => updateRoundName(round.id, event.target.value)}
                        className="min-w-0 border border-gray-300 rounded-lg px-3 py-2 font-semibold text-gray-800"
                        aria-label="Nombre de ronda"
                      />
                      <span className="text-sm text-gray-500 whitespace-nowrap">({round.matchCount} partidos)</span>
                    </div>
                  ) : (
                    <h4 className="font-semibold text-gray-800">{round.name} ({round.matchCount} partidos)</h4>
                  )}
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => removeRound(round.id)}
                      className="inline-flex items-center gap-1 text-sm text-red-600 hover:text-red-700 font-medium"
                      title="Eliminar ronda"
                    >
                      <Trash2 className="w-4 h-4" />
                      Eliminar ronda
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                  {tournament.matches
                    .filter(match => match.stage === 'playoff' && match.roundId === round.id)
                    .map((match, index) => (
                      <div key={match.id} className="space-y-1">
                        <p className="text-sm font-medium text-gray-600">{round.name} · Partido {index + 1}</p>
                        {renderScoreCard(match, tournament.pairs.map(pair => pair.id))}
                      </div>
                    ))}
                </div>
              </div>
            ))}
        </div>
        ) : sortedPlayoffRounds.length === 0 ? (
          <div className="rounded-lg bg-gray-50 p-6 text-center text-sm text-gray-500">
            Todavia no hay rondas de play off para mostrar en las llaves.
          </div>
        ) : (
          <div
            className="w-full min-w-0 max-w-full overflow-x-auto overscroll-x-contain rounded-xl border border-gray-200 bg-slate-50"
            tabIndex={0}
            aria-label="Llaves del play off. Desplazar horizontalmente para ver todas las rondas."
          >
            <div ref={bracketRef} className="relative flex w-max min-w-full gap-8 p-3 sm:gap-12 sm:p-5">
              <svg
                className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
                aria-hidden="true"
              >
                {bracketConnections.map((path, index) => (
                  <path
                    key={`${path}-${index}`}
                    d={path}
                    fill="none"
                    stroke="rgb(156 163 175)"
                    strokeWidth="2"
                    vectorEffect="non-scaling-stroke"
                  />
                ))}
              </svg>
              {sortedPlayoffRounds.map(round => {
                const roundMatches = playoffMatchesByRound(round.id);
                return (
                  <div key={round.id} className="flex w-[calc(100vw-3.5rem)] max-w-72 flex-col">
                    <div className="mb-4 text-center">
                      <h4 className="font-semibold text-gray-900">{round.name}</h4>
                      <p className="text-xs text-gray-500">{roundMatches.length} partidos</p>
                    </div>
                    <div className="flex flex-1 flex-col justify-around gap-5">
                      {roundMatches.map((match, index) => renderBracketMatch(match, index))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>
      )}

      {showGeneratedRegistrations && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => setShowGeneratedRegistrations(false)} onKeyDown={event => { if (event.key === 'Escape') setShowGeneratedRegistrations(false); }}>
        <div role="dialog" aria-modal="true" aria-labelledby="generated-registrations-title" className="max-h-[85dvh] w-full max-w-3xl overflow-auto rounded-xl bg-white p-6 shadow-2xl space-y-4" onClick={event => event.stopPropagation()}>
          <div className="flex items-start justify-between gap-3">
            <h3 id="generated-registrations-title" className="text-xl font-bold text-gray-900">Inscripciones generadas — {draft.name}</h3>
            <button type="button" autoFocus aria-label="Cerrar inscripciones generadas" onClick={() => setShowGeneratedRegistrations(false)} className="rounded-lg p-1 text-gray-500 hover:bg-gray-100"><X className="h-6 w-6" /></button>
          </div>
          <p className="text-sm text-gray-600">Estado calculado con los movimientos de Cuenta Corriente. Los pagos se aplican primero a las deudas más antiguas.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-sm font-medium text-gray-700">
              <span>Buscar jugador</span>
              <input type="search" value={registrationSearch} onChange={event => setRegistrationSearch(event.target.value)} placeholder="Nombre del jugador" className="w-full rounded-lg border border-gray-300 px-3 py-2 font-normal" />
            </label>
            <label className="space-y-1 text-sm font-medium text-gray-700">
              <span>Estado de pago</span>
              <select value={registrationPaymentFilter} onChange={event => setRegistrationPaymentFilter(event.target.value as typeof registrationPaymentFilter)} className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 font-normal">
                <option value="all">Todas</option>
                <option value="paid">Pagadas</option>
                <option value="pending">Pendientes</option>
              </select>
            </label>
          </div>
          <p role="status" className="text-sm text-gray-600">Mostrando {filteredRegistrations.length} de {draft.registrations?.length || 0} inscripciones</p>
          <div className="overflow-x-auto rounded-lg border border-gray-200">
            <table className="w-full text-sm">
              <thead className="bg-gray-50"><tr><th className="p-3 text-left">Jugador</th><th className="p-3 text-right">Inscripción generada</th><th className="p-3 text-left">Estado de cobro</th>{onViewRegistrationSale && <th className="p-3 text-left">Acción</th>}</tr></thead>
              <tbody>{filteredRegistrations.map(({ item, sale, deleted, balance, paid }) => {
                return <tr key={item.playerId} className="border-t border-gray-100">
                  <td className="p-3">{item.playerName}</td>
                  <td className="p-3 text-right whitespace-nowrap">{formatCurrency(item.amount)}</td>
                  <td className="p-3"><span className={`inline-flex rounded-full px-3 py-1 font-medium ${deleted || balance === undefined && !paid ? 'bg-gray-100 text-gray-700' : paid ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'}`}>
                    {deleted ? 'Venta eliminada' : paid ? 'Inscripción pagada' : balance === undefined ? 'Sin movimiento en cuenta corriente' : 'Inscripción pendiente de cobro'}
                  </span></td>
                  {onViewRegistrationSale && <td className="p-3">{sale && <button type="button" onClick={() => { setShowGeneratedRegistrations(false); onViewRegistrationSale(sale); }} className="whitespace-nowrap rounded-lg border border-blue-200 px-3 py-2 font-medium text-blue-700 hover:bg-blue-50">Ver venta</button>}</td>}
                </tr>;
              })}
              {filteredRegistrations.length === 0 && <tr><td colSpan={onViewRegistrationSale ? 4 : 3} className="p-6 text-center text-gray-500">No hay inscripciones que coincidan con los filtros.</td></tr>}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap justify-end gap-3 border-t pt-4">
            {registrationPreview.pending.length > 0 && registrationBillingAvailable && onGenerateRegistrations && <button type="button" disabled={!registrationPreview.validFee || saving} onClick={() => { setShowGeneratedRegistrations(false); setShowRegistrationReview(true); }} className="rounded-lg bg-blue-600 px-4 py-2 font-medium text-white hover:bg-blue-700 disabled:opacity-50">Generar pendientes ({registrationPreview.pending.length})</button>}
            <button type="button" onClick={() => setShowGeneratedRegistrations(false)} className="rounded-lg border border-gray-300 px-4 py-2">Cerrar</button>
          </div>
        </div>
      </div>}
      {showRegistrationReview && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
        <div role="dialog" aria-modal="true" aria-labelledby="registration-review-title" className="max-h-[85dvh] w-full max-w-xl overflow-auto rounded-xl bg-white p-6 shadow-2xl space-y-4">
          <h3 id="registration-review-title" className="text-xl font-bold text-gray-900">Generar inscripciones — {draft.name}</h3>
          <p className="text-sm text-gray-600">Se creará una venta directa en cuenta corriente por cada jugador pendiente. Esta acción no registra cobros ni activa el torneo.</p>
          {saveMessage && <p role="status" className="text-sm text-gray-700">{saveMessage}</p>}
          <p>{registrationPreview.pending.length} jugadores × {formatCurrency(registrationPreview.fee)} = <strong>{formatCurrency(registrationPreview.total)}</strong></p>
          <ul className="divide-y divide-gray-100">{registrationPreview.pending.map(item => <li key={item.id} className="py-2 flex justify-between gap-3"><span>{item.name}</span><span className={item.player?.currentAccountEnabled ? 'text-green-700' : 'text-red-700'}>{item.player?.currentAccountEnabled ? formatCurrency(registrationPreview.fee) : 'Cuenta corriente no habilitada'}</span></li>)}</ul>
          {registrationPreview.alreadyGenerated > 0 && <p className="text-sm text-gray-600">Se omiten {registrationPreview.alreadyGenerated} inscripciones ya generadas.</p>}
          {registrationPreview.blocked.length > 0 && <p role="alert" className="text-sm text-red-700">Habilitá la cuenta corriente de los jugadores indicados desde Jugadores antes de generar. No se creará un lote parcial.</p>}
          <div className="flex justify-end gap-3 border-t pt-4">
            <button type="button" onClick={() => setShowRegistrationReview(false)} className="rounded-lg border border-gray-300 px-4 py-2">Volver</button>
            <button type="button" onClick={() => void generateRegistrations()} disabled={registrationPreview.blocked.length > 0 || !registrationPreview.validFee || !registrationPreview.pending.length}
              className="rounded-lg bg-green-600 px-4 py-2 font-medium text-white hover:bg-green-700 disabled:opacity-50">Confirmar generación</button>
          </div>
        </div>
      </div>}
      {showNewPlayer && onCreatePlayer && (
        <PlayerEditForm onCancel={() => setShowNewPlayer(false)} onSave={async data => {
          if (savingRef.current) return;
          savingRef.current = true;
          setSaving(true);
          try {
            const player = await onCreatePlayer(data);
            setCreatedPlayers(previous => [...previous, player]);
            setShowNewPlayer(false);
            savingRef.current = false;
            setSaving(false);
            await selectPairSearchPlayer(player);
          } catch (error) {
            alert(error instanceof Error ? error.message : 'No se pudo registrar el jugador.');
          } finally {
            savingRef.current = false;
            setSaving(false);
          }
        }} />
      )}
      {pairSearchTarget && !showNewPlayer && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-xl shadow-2xl max-w-2xl w-full max-h-[80vh] overflow-hidden">
            <div className="p-6 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-xl font-bold text-gray-900">Buscar jugador</h3>
                  <p className="text-sm text-gray-600">Filtra por nombre y selecciona el jugador para la pareja.</p>
                </div>
                <button onClick={closePairSearch} className="text-gray-400 hover:text-gray-600">
                  <X className="w-6 h-6" />
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-[1fr_auto] gap-2">
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 w-5 h-5" />
                  <input
                    type="text"
                    placeholder="Nombre del jugador"
                    value={pairSearchTerm}
                    onChange={(event) => setPairSearchTerm(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        setPairSearchSubmittedTerm(pairSearchTerm);
                      }
                    }}
                    className="w-full pl-10 pr-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-green-500 focus:border-green-500"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setPairSearchSubmittedTerm(pairSearchTerm)}
                  className="inline-flex items-center justify-center gap-2 bg-blue-600 text-white px-4 py-3 rounded-lg hover:bg-blue-700 font-medium"
                >
                  <Search className="w-4 h-4" />
                  Buscar
                </button>
              </div>

              <div className="max-h-96 overflow-y-auto space-y-2">
                {pairSearchSubmittedTerm.trim() === '' ? (
                  <div className="text-sm text-gray-500 bg-gray-50 rounded-lg p-4">
                    Ingresa un nombre y presiona Buscar.
                  </div>
                ) : pairSearchResults.length === 0 ? (
                  <div className="text-center py-8">
                    <User className="w-12 h-12 text-gray-400 mx-auto mb-4" />
                    <h4 className="text-lg font-medium text-gray-900 mb-2">No se encontraron jugadores disponibles</h4>
                    <p className="text-gray-600">Revisa el nombre o verifica si el jugador ya integra otra pareja.</p>
                  </div>
                ) : (
                  pairSearchResults.map(player => (
                    <button
                      key={player.id}
                      type="button"
                      onClick={() => selectPairSearchPlayer(player)}
                      className="w-full p-4 border border-gray-200 rounded-lg hover:border-green-300 hover:bg-green-50 transition-all text-left"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-10 h-10 rounded-full bg-gray-100 flex items-center justify-center flex-shrink-0">
                            <User className="w-5 h-5 text-gray-600" />
                          </div>
                          <div className="min-w-0">
                            <p className="font-medium text-gray-900 truncate">{player.name}</p>
                            <p className="text-sm text-gray-600 truncate">{player.email || 'Sin email'}</p>
                            <p className="text-sm text-gray-500 truncate">{player.phone || 'Sin telefono'}</p>
                          </div>
                        </div>
                        <Check className="w-5 h-5 text-green-600 flex-shrink-0" />
                      </div>
                    </button>
                  ))
                )}
              </div>

              <div className="flex justify-between gap-2 pt-4 border-t">
                {onCreatePlayer && <button type="button" onClick={() => setShowNewPlayer(true)} className="px-4 py-2 bg-green-600 text-white rounded-lg">Registrar nuevo jugador</button>}
                <button
                  onClick={closePairSearch}
                  className="px-6 py-2 bg-gray-600 text-white rounded-lg font-medium hover:bg-gray-700"
                >
                  Cerrar
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </fieldset>
  );
};

export default TournamentManager;
