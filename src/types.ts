export type OrderStatus = 'pending' | 'preparing' | 'ready' | 'completed' | 'cancelled';
export type ReservationStatus = 'pending' | 'confirmed' | 'declined' | 'cancelled';

export interface OrderItem {
  name: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  riceOption?: string;
}

export interface Order {
  id: string;
  order_type: 'delivery' | 'takeaway' | 'dinein';
  customer_name: string | null;
  customer_phone: string | null;
  address_or_table: string | null;
  special_notes: string | null;
  items: OrderItem[];
  total: number;
  status: OrderStatus;
  created_at: string;
}

export interface Reservation {
  id: string;
  name: string;
  phone: string;
  party_size: number;
  reservation_date: string;
  reservation_time: string;
  notes: string | null;
  status: ReservationStatus;
  created_at: string;
}
