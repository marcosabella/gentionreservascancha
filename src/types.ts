export interface Court {
  id: string;
  stockLocationId?: string;
  name: string;
  description: string;
  pricePerTurn: number;
  features: string[];
  startTime: string;
  endTime: string;
}

export interface Booking {
  id: string;
  stockLocationId?: string;
  courtId: string;
  courtName: string;
  date: string;
  startTime: string;
  endTime: string;
  players: Player[];
  totalPrice: number;
  consumptions: Consumption[];
  status: 'confirmed' | 'pending' | 'cancelled' | 'in-progress' | 'completed';
  createdAt: string;
  closedAt?: string;
  finalTotal?: number;
  paymentMethod?: 'cash' | 'card' | 'transfer' | 'current_account';
  isRecurring?: boolean; // Indica si es un turno fijo
  recurringBookingId?: string; // ID del turno fijo que lo generó
}

export interface Player {
  id: string;
  name: string;
  email: string;
  phone: string;
  isOrganizer: boolean;
  paymentMethod?: 'cash' | 'card' | 'transfer' | 'current_account';
  paymentSplits?: PaymentSplit[];
}

export type PaymentMethod = 'cash' | 'card' | 'transfer' | 'current_account';

export interface PaymentSplit {
  method: PaymentMethod | 'complimentary';
  amount: number;
  complimentaryFor?: 'court' | 'consumptions' | 'custom';
  reason?: string;
  approvedBy?: string;
  approvedAt?: string;
}

export interface Consumption {
  id: string;
  consumableId?: string;
  name: string;
  price: number;
  quantity: number;
  category: 'equipment' | 'food' | 'drink' | 'other';
  splitBetweenPlayers: boolean;
  assignedToPlayers?: string[]; // Player IDs if not split equally
}

export interface ConsumableItem {
  id: string;
  stockLocationId?: string;
  name: string;
  price: number;
  category: string;
  description: string;
  available: boolean;
  icon?: string;
  stockEnabled?: boolean;
  stockQuantity?: number;
  stockMinimum?: number;
  initialStock?: number;
}

export interface StockMovement {
  id: string;
  location_id?: string;
  created_at: string;
  kind: string;
  quantity: number;
  balance: number;
  reason: string;
  actor_name: string;
  source_kind: string | null;
  source_id: string | null;
}

export interface StockLocation {
  id: string;
  name: string;
  is_default: boolean;
}

export interface LocationStock {
  is_assigned?: boolean;
  product_id: string;
  location_id: string;
  stock_enabled: boolean;
  stock_quantity: number;
  stock_minimum: number;
}

export interface ConsumableCategory {
  id: string;
  name: string;
  label: string;
  color: string;
  defaultIcon: string;
  createdAt: string;
}

export interface TimeSlot {
  time: string;
  available: boolean;
  bookingId?: string;
  recurringBookingId?: string;
  unavailableId?: string;
}

export interface ScheduleSettings {
  startTime: string;
  endTime: string;
  slotDuration: number; // in minutes
}

export interface PlayerProfile {
  id: string;
  currentAccountEnabled?: boolean;
  name: string;
  email: string;
  phone: string;
  gender?: 'masculino' | 'femenino';
  category?: number; // 1 to 7
  createdAt: string;
  totalBookings: number;
  lastBooking?: string;
}

export interface Sale {
  id: string;
  stockLocationId?: string;
  type: 'direct' | 'booking'; // direct = venta directa, booking = turno finalizado
  date: string;
  time: string;
  customerType: 'registered' | 'guest';
  customer: {
    id?: string; // Only for registered customers
    name: string;
    email?: string;
    phone?: string;
  };
  items: SaleItem[];
  distribution?: SaleDistribution;
  totalAmount: number;
  paymentMethod: 'cash' | 'card' | 'transfer' | 'current_account';
  notes?: string;
  createdAt: string;
  bookingId?: string; // Solo para ventas tipo 'booking'
  courtName?: string; // Solo para ventas tipo 'booking'
  bookingTotalPrice?: number; // Precio de cancha del turno finalizado
  bookingPlayers?: Player[]; // Jugadores del turno finalizado
  bookingConsumptions?: Consumption[]; // Consumibles con asignacion original del turno
}

export interface SaleParticipant {
  id: string;
  name: string;
  registered: boolean;
  paymentMethod?: PaymentMethod | 'complimentary';
  complimentary?: {
    amount: number;
    reason?: string;
    approvedBy?: string;
    approvedAt?: string;
  };
  email?: string;
  phone?: string;
}

export interface SaleDistribution {
  participants: SaleParticipant[];
  items: {
    consumableId: string;
    splitBetweenPlayers: boolean;
    assignedToPlayers: string[];
  }[];
}

export interface SaleItem {
  id: string;
  consumableId: string;
  name: string;
  price: number;
  quantity: number;
  subtotal: number;
}

export interface CurrentAccountEntry {
  id: string;
  stockLocationId?: string;
  playerId: string;
  type: 'debit' | 'credit'; // debit = debe, credit = pago
  amount: number;
  description: string;
  date: string;
  time: string;
  relatedBookingId?: string; // Si viene de un turno
  relatedSaleId?: string; // Si viene de una venta
  paymentMethod?: 'cash' | 'card' | 'transfer'; // Solo para créditos (pagos)
  createdAt: string;
}

export interface PlayerCurrentAccount {
  playerId: string;
  playerName: string;
  balance: number; // Saldo actual (negativo = debe, positivo = a favor)
  entries: CurrentAccountEntry[];
  lastMovement?: string;
}

export interface RecurringBooking {
  id: string;
  playerId: string;
  playerName: string;
  courtId: string;
  courtName: string;
  dayOfWeek: number; // 0 = Domingo, 1 = Lunes, ..., 6 = Sábado
  startTime: string;
  endTime: string;
  isActive: boolean;
  createdAt: string;
  skipDates: string[]; // Fechas específicas donde NO se debe crear el turno (formato YYYY-MM-DD)
}

export interface CourtUnavailability {
  id: string;
  courtId: string;
  courtName: string;
  title: string;
  reason: 'class' | 'closed' | 'maintenance' | 'other';
  date?: string;
  dayOfWeek?: number;
  startTime: string;
  endTime: string;
  isRecurring: boolean;
  isActive: boolean;
  notes?: string;
  createdAt: string;
}

export interface TournamentPair {
  id: string;
  player1Id: string;
  player1Name: string;
  player2Id?: string;
  player2Name?: string;
}

export interface TournamentZone {
  id: string;
  name: string;
  pairIds: string[];
}

export interface TournamentPlayoffRound {
  id: string;
  name: string;
  matchCount: number;
  order: number;
}

export interface TournamentSetScore {
  pair1Games: number;
  pair2Games: number;
}

export interface TournamentMatch {
  id: string;
  stage: 'zone' | 'playoff';
  zoneId?: string;
  roundId?: string;
  pair1Id?: string;
  pair2Id?: string;
  pair1Label?: string;
  pair2Label?: string;
  scheduledDate?: string;
  scheduledTime?: string;
  sets: TournamentSetScore[];
  winnerPairId?: string;
}

export interface Tournament {
  id: string;
  name: string;
  isActive: boolean;
  pairs: TournamentPair[];
  zones: TournamentZone[];
  playoffRounds: TournamentPlayoffRound[];
  matches: TournamentMatch[];
  registrationFee?: number;
  registrations?: TournamentRegistration[];
  createdAt: string;
}

export interface TournamentRegistration {
  playerId: string;
  playerName: string;
  amount: number;
  saleId: string | null;
  createdAt: string;
}

export type UserRole = 'admin' | 'player' | 'employee';

export interface AppUser {
  id: string;
  username: string;
  password: string;
  role: UserRole;
  permissions?: string[];
  courtIds?: string[] | null;
  playerId?: string; // Solo para usuarios tipo 'player'
  isActive: boolean;
  createdAt: string;
  lastLogin?: string;
  lastActiveAt?: string | null;
}

export interface AuthUser {
  id: string;
  username: string;
  role: UserRole;
  permissions?: string[];
  courtIds?: string[] | null;
  playerId?: string;
  playerData?: PlayerProfile;
}
