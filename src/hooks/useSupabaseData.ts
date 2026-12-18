import { useCallback, useEffect, useMemo, useState } from 'react';
import { canReadEmployeeTable } from '../config/permissions';
import { locationManagementEnabled } from '../config/complex';
import { canAccessCourt } from '../../supabase/functions/_shared/courtAccess';
import type { AuthUser, StockLocation, LocationStock } from '../types';
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { loadTournamentRows, tournamentFromRow } from '../services/tournamentData';
import {
  Court,
  PlayerProfile,
  ConsumableCategory,
  ConsumableItem,
  Booking,
  RecurringBooking,
  CourtUnavailability,
  Sale,
  CurrentAccountEntry,
  Tournament
} from '../types';

const isBrowserOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;
const defaultScheduleSettings = { startTime: '08:00', endTime: '22:00' };

export const useSupabaseData = (user: AuthUser | null = null) => {
  const enabled = !!user;
  const permissionKey = JSON.stringify([user?.permissions ?? [], user?.courtIds ?? null]);
  const [courts, setCourts] = useState<Court[]>([]);
  const [players, setPlayers] = useState<PlayerProfile[]>([]);
  const [categories, setCategories] = useState<ConsumableCategory[]>([]);
  const [consumables, setConsumables] = useState<ConsumableItem[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [recurringBookings, setRecurringBookings] = useState<RecurringBooking[]>([]);
  const [courtUnavailabilities, setCourtUnavailabilities] = useState<CourtUnavailability[]>([]);
  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [tournamentBillingAvailable, setTournamentBillingAvailable] = useState(false);
  const [sales, setSales] = useState<Sale[]>([]);
  const [currentAccountEntries, setCurrentAccountEntries] = useState<CurrentAccountEntry[]>([]);
  const [scheduleSettings, setScheduleSettings] = useState(defaultScheduleSettings);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stockLocations, setStockLocations] = useState<StockLocation[]>([]);
  const [locationStocks, setLocationStocks] = useState<LocationStock[]>([]);
  const [locationStockAvailable, setLocationStockAvailable] = useState(false);

  const resetData = useCallback(() => {
    setCourts([]);
    setStockLocations([]);
    setLocationStocks([]);
    setLocationStockAvailable(false);
    setPlayers([]);
    setCategories([]);
    setConsumables([]);
    setBookings([]);
    setRecurringBookings([]);
    setCourtUnavailabilities([]);
    setTournaments([]);
    setTournamentBillingAvailable(false);
    setSales([]);
    setCurrentAccountEntries([]);
    setScheduleSettings(defaultScheduleSettings);
  }, []);

  const loadLocationStock = useCallback(async () => {
    if (!locationManagementEnabled) {
      setLocationStockAvailable(false); setStockLocations([]); setLocationStocks([]); return false;
    }
    const locations = await supabase.from('stock_locations').select('id,name,is_default').order('name');
    if (locations.error && ['42P01','PGRST205'].includes(locations.error.code)) {
      setLocationStockAvailable(false); setStockLocations([]); setLocationStocks([]); return false;
    }
    if (locations.error) throw locations.error;
    const balances = await supabase.from('product_location_stock').select('*');
    if (balances.error) throw balances.error;
    setLocationStockAvailable(true);
    setStockLocations(locations.data || []);
    setLocationStocks(balances.data || []);
    return true;
  }, []);

  // Refresh inventory without unmounting an open stock or sales form.
  const refreshStock = useCallback(async () => {
    if (!enabled || !isSupabaseConfigured || !canReadEmployeeTable(user, 'consumables')) return;
    const locationsAvailable = await loadLocationStock();
    const { data, error: stockError } = locationsAvailable ? await supabase.rpc('inventory_catalog') : await supabase.from('consumables').select('*').order('name');
    if (stockError) throw stockError;
    setConsumables((data || []).map((product: any) => ({ id: product.id, name: product.name,
      description: product.description, price: product.price, category: product.category,
      available: product.available, icon: product.icon, stockEnabled: product.stock_enabled ?? false,
      stockQuantity: product.stock_quantity ?? 0, stockMinimum: product.stock_minimum ?? 0 })));
  }, [enabled, user?.id, user?.role, permissionKey, loadLocationStock]);

  const loadData = useCallback(async (quiet = false) => {
    if (!enabled || !isSupabaseConfigured || !supabase) {
      setLoading(false);
      return;
    }

    if (isBrowserOffline()) {
      setError('Sin conexion a internet. No se pudo cargar Supabase.');
      setLoading(false);
      return;
    }

    if (!quiet) setLoading(true);
    setError(null);

    try {
      const locationsAvailable = await loadLocationStock();
      const { data: courtsData, error: courtsError } = canReadEmployeeTable(user, 'courts') ? await supabase
        .from('courts')
        .select('*')
        .order('name') : { data: [], error: null };

      if (courtsError) throw courtsError;

      setCourts((courtsData || []).map(court => ({
        id: court.id,
        stockLocationId: court.stock_location_id,
        name: court.name,
        description: court.description,
        pricePerTurn: court.price_per_turn,
        features: court.features || [],
        startTime: court.start_time || '08:00',
        endTime: (import.meta.env.DEV && import.meta.env.VITE_DEV_COURT_END_TIME) || court.end_time || '22:00'
      })));

      const { data: playersData, error: playersError } = canReadEmployeeTable(user, 'players') ? await supabase
        .from('players')
        .select('*')
        .order('name') : { data: [], error: null };

      if (playersError) throw playersError;

      setPlayers((playersData || []).map(player => ({
        id: player.id,
        name: player.name,
        email: player.email,
        phone: player.phone,
        gender: player.gender,
        category: player.category,
        currentAccountEnabled: player.current_account_enabled === true,
        totalBookings: player.total_bookings,
        lastBooking: player.last_booking,
        createdAt: player.created_at
      })));

      const { data: categoriesData, error: categoriesError } = canReadEmployeeTable(user, 'consumable_categories') ? await supabase
        .from('consumable_categories')
        .select('*')
        .order('name') : { data: [], error: null };

      if (categoriesError) throw categoriesError;

      setCategories((categoriesData || []).map(category => ({
        id: category.id,
        name: category.name,
        label: category.label,
        color: category.color,
        defaultIcon: category.default_icon,
        createdAt: category.created_at
      })));

      const { data: consumablesData, error: consumablesError } = canReadEmployeeTable(user, 'consumables')
        ? locationsAvailable ? await supabase.rpc('inventory_catalog') : await supabase.from('consumables').select('*').order('name')
        : { data: [], error: null };

      if (consumablesError) throw consumablesError;

      setConsumables((consumablesData || []).map(consumable => ({
        id: consumable.id,
        name: consumable.name,
        description: consumable.description,
        price: consumable.price,
        category: consumable.category,
        available: consumable.available,
        icon: consumable.icon,
        stockEnabled: consumable.stock_enabled ?? false,
        stockQuantity: consumable.stock_quantity ?? 0,
        stockMinimum: consumable.stock_minimum ?? 0
      })));

      const { data: bookingsData, error: bookingsError } = canReadEmployeeTable(user, 'bookings') ? await supabase
        .from('bookings')
        .select(`
          *,
          booking_players(*),
          booking_consumptions(*)
        `)
        .order('date', { ascending: false }) : { data: [], error: null };

      if (bookingsError) throw bookingsError;

      setBookings((bookingsData || []).map(booking => ({
        id: booking.id,
        stockLocationId: booking.stock_location_id,
        courtId: booking.court_id,
        courtName: booking.court_name,
        date: booking.date,
        startTime: booking.start_time,
        endTime: booking.end_time,
        totalPrice: booking.total_price,
        finalTotal: booking.final_total,
        status: booking.status as any,
        isRecurring: booking.is_recurring,
        recurringBookingId: booking.recurring_booking_id,
        closedAt: booking.closed_at,
        createdAt: booking.created_at,
        players: [...(booking.booking_players || [])].sort((a, b) => Number(b.is_organizer) - Number(a.is_organizer)).map((bp: any) => ({
          id: bp.player_id,
          name: bp.player_name,
          email: bp.player_email,
          phone: bp.player_phone,
          isOrganizer: bp.is_organizer,
          paymentMethod: bp.payment_method,
          paymentSplits: bp.payment_splits || undefined
        })),
        consumptions: (booking.booking_consumptions || []).map((bc: any) => ({
          id: bc.id,
          consumableId: bc.consumable_id,
          name: bc.name,
          price: bc.price,
          quantity: bc.quantity,
          category: bc.category,
          splitBetweenPlayers: bc.split_between_players,
          assignedToPlayers: bc.assigned_to_players
        }))
      })));

      const { data: recurringData, error: recurringError } = canReadEmployeeTable(user, 'recurring_bookings') ? await supabase
        .from('recurring_bookings')
        .select('*')
        .order('created_at', { ascending: false }) : { data: [], error: null };

      if (recurringError) throw recurringError;

      setRecurringBookings((recurringData || []).map(recurring => ({
        id: recurring.id,
        playerId: recurring.player_id,
        playerName: recurring.player_name,
        courtId: recurring.court_id,
        courtName: recurring.court_name,
        dayOfWeek: recurring.day_of_week,
        startTime: recurring.start_time,
        endTime: recurring.end_time,
        isActive: recurring.is_active,
        skipDates: recurring.skip_dates,
        createdAt: recurring.created_at
      })));

      const { data: unavailabilityData, error: unavailabilityError } = canReadEmployeeTable(user, 'court_unavailabilities') ? await supabase
        .from('court_unavailabilities')
        .select('*')
        .order('created_at', { ascending: false }) : { data: [], error: null };

      if (unavailabilityError) throw unavailabilityError;

      setCourtUnavailabilities((unavailabilityData || []).map(item => ({
        id: item.id,
        courtId: item.court_id,
        courtName: item.court_name,
        title: item.title,
        reason: item.reason,
        date: item.date || undefined,
        dayOfWeek: item.day_of_week ?? undefined,
        startTime: item.start_time,
        endTime: item.end_time,
        isRecurring: item.is_recurring,
        isActive: item.is_active,
        notes: item.notes || undefined,
        createdAt: item.created_at
      })));

      const tournamentResult = canReadEmployeeTable(user, 'tournaments') ? await loadTournamentRows(supabase) : { data: [], billingAvailable: false };
      setTournaments(tournamentResult.data.map(tournamentFromRow));
      setTournamentBillingAvailable(tournamentResult.billingAvailable);

      const { data: salesData, error: salesError } = canReadEmployeeTable(user, 'sales') ? await supabase
        .from('sales')
        .select(`
          *,
          sale_items(*)
        `)
        .order('created_at', { ascending: false }) : { data: [], error: null };

      if (salesError) throw salesError;

      setSales((salesData || []).map(sale => ({
        id: sale.id,
        stockLocationId: sale.stock_location_id,
        type: sale.type as any,
        date: sale.date,
        time: sale.time,
        customerType: sale.customer_type as any,
        customer: {
          id: sale.customer_id,
          name: sale.customer_name,
          email: sale.customer_email,
          phone: sale.customer_phone
        },
        items: (sale.sale_items || []).map((item: any) => ({
          id: item.id,
          consumableId: item.consumable_id,
          name: item.name,
          price: item.price,
          quantity: item.quantity,
          subtotal: item.subtotal
        })),
        totalAmount: sale.total_amount,
        distribution: sale.distribution || undefined,
        paymentMethod: sale.payment_method as any,
        notes: sale.notes,
        bookingId: sale.booking_id,
        courtName: sale.court_name,
        createdAt: sale.created_at
      })));

      const { data: entriesData, error: entriesError } = canReadEmployeeTable(user, 'current_account_entries') ? await supabase
        .from('current_account_entries')
        .select('*')
        .order('created_at', { ascending: false }) : { data: [], error: null };

      if (entriesError) throw entriesError;

      setCurrentAccountEntries((entriesData || []).map(entry => ({
        id: entry.id,
        playerId: entry.player_id,
        type: entry.type as any,
        amount: entry.amount,
        description: entry.description,
        date: entry.date,
        time: entry.time,
        relatedBookingId: entry.related_booking_id,
        relatedSaleId: entry.related_sale_id,
        stockLocationId: entry.stock_location_id,
        paymentMethod: entry.payment_method as any,
        createdAt: entry.created_at
      })));

      const { data: scheduleData, error: scheduleError } = canReadEmployeeTable(user, 'schedule_settings') ? await supabase
        .from('schedule_settings')
        .select('*')
        .limit(1) : { data: [], error: null };

      if (scheduleError) throw scheduleError;

      if (scheduleData && scheduleData.length > 0) {
        setScheduleSettings({
          startTime: scheduleData[0].start_time,
          endTime: scheduleData[0].end_time
        });
      }
    } catch (err) {
      console.error('Error loading data from Supabase:', err);
      setError(err && typeof err === 'object' && 'message' in err ? String(err.message) : 'Error cargando datos de Supabase');
    } finally {
      if (!quiet) setLoading(false);
    }
  }, [enabled, user?.id, user?.role, permissionKey, loadLocationStock]);

  useEffect(() => {
    if (enabled && isSupabaseConfigured) {
      loadData();
    } else {
      resetData();
      setError(null);
      setLoading(false);
    }
  }, [enabled, loadData, resetData]);

  useEffect(() => {
    if (!enabled || !isSupabaseConfigured || !canReadEmployeeTable(user, 'consumables')) return;
    const update = () => { refreshStock().catch(err => console.error('No se pudo actualizar el stock:', err)); };
    // Focus and a light periodic refresh also work when Realtime is unavailable.
    window.addEventListener('focus', update);
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') update(); }, 30000);
    return () => { window.removeEventListener('focus', update); window.clearInterval(timer); };
  }, [enabled, refreshStock]);

  const scopedData = useMemo(() => ({
    courts: courts.filter(court => canAccessCourt(user, court.id)),
    bookings: bookings.filter(booking => canAccessCourt(user, booking.courtId)),
    recurringBookings: recurringBookings.filter(booking => canAccessCourt(user, booking.courtId)),
    courtUnavailabilities: courtUnavailabilities.filter(block => canAccessCourt(user, block.courtId)),
  }), [courts, bookings, recurringBookings, courtUnavailabilities, user?.id, user?.role, permissionKey]);

  return {
    stockLocations,
    locationStocks,
    locationStockAvailable,
    courts: scopedData.courts,
    players,
    categories,
    consumables,
    bookings: scopedData.bookings,
    recurringBookings: scopedData.recurringBookings,
    courtUnavailabilities: scopedData.courtUnavailabilities,
    tournaments,
    tournamentBillingAvailable,
    sales,
    currentAccountEntries,
    scheduleSettings,
    loading,
    error,
    refetch: loadData,
    refreshLocations: () => loadData(true),
    refreshStock,
    setCourts,
    setPlayers,
    setCategories,
    setConsumables,
    setBookings,
    setRecurringBookings,
    setCourtUnavailabilities,
    setTournaments,
    setSales,
    setCurrentAccountEntries,
    setScheduleSettings
  };
};
