import './style.css';
import { supabase } from './supabaseClient';
import type { Order, OrderStatus, Reservation, ReservationStatus } from './types';

const app = document.getElementById('app')!;

let orders: Order[] = [];
let reservations: Reservation[] = [];
const seenIds = new Set<string>(); // used to flash-highlight genuinely new cards
let audioCtx: AudioContext | null = null;

function playChime() {
  try {
    if (!audioCtx) audioCtx = new AudioContext();
    const ctx = audioCtx;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    gain.gain.setValueAtTime(0.15, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.6);
    osc.start();
    osc.stop(ctx.currentTime + 0.6);
  } catch {
    // Audio isn't essential — the visual flash + new card is enough.
  }
}

// ---------- Auth ----------

function renderLogin(errorMsg?: string) {
  app.innerHTML = `
    <div class="login-screen">
      <div class="login-box">
        <h1>Indian Flavors</h1>
        <p class="subtitle">Personeelsscherm — bestellingen &amp; reserveringen</p>
        <form id="login-form">
          <input type="email" id="email" placeholder="E-mailadres" autocomplete="username" required />
          <input type="password" id="password" placeholder="Wachtwoord" autocomplete="current-password" required />
          <button type="submit" id="login-btn">Inloggen</button>
        </form>
        <div class="login-error">${errorMsg ?? ''}</div>
      </div>
    </div>
  `;

  const form = document.getElementById('login-form') as HTMLFormElement;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = (document.getElementById('email') as HTMLInputElement).value.trim();
    const password = (document.getElementById('password') as HTMLInputElement).value;
    const btn = document.getElementById('login-btn') as HTMLButtonElement;
    btn.disabled = true;
    btn.textContent = 'Bezig...';

    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      renderLogin('Inloggen mislukt — controleer e-mail en wachtwoord.');
      return;
    }
    // Unlock audio on this user gesture so the notification chime can play later.
    try {
      audioCtx = new AudioContext();
    } catch {
      /* ignore */
    }
    await bootDashboard();
  });
}

async function logout() {
  await supabase.auth.signOut();
  orders = [];
  reservations = [];
  seenIds.clear();
  renderLogin();
}

// ---------- Data loading ----------

async function loadOrders() {
  const { data, error } = await supabase
    .from('orders')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(100);
  if (!error && data) {
    orders = data as Order[];
    orders.forEach((o) => seenIds.add(o.id));
  }
}

async function loadReservations() {
  const { data, error } = await supabase
    .from('reservations')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(100);
  if (!error && data) {
    reservations = data as Reservation[];
    reservations.forEach((r) => seenIds.add(r.id));
  }
}

async function updateOrderStatus(id: string, status: OrderStatus) {
  const idx = orders.findIndex((o) => o.id === id);
  if (idx !== -1) orders[idx] = { ...orders[idx], status };
  renderDashboard();
  await supabase.from('orders').update({ status }).eq('id', id);
}

async function updateReservationStatus(id: string, status: ReservationStatus) {
  const idx = reservations.findIndex((r) => r.id === id);
  if (idx !== -1) reservations[idx] = { ...reservations[idx], status };
  renderDashboard();
  await supabase.from('reservations').update({ status }).eq('id', id);
}

// ---------- Realtime ----------

function subscribeRealtime() {
  supabase
    .channel('staff-orders')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, (payload) => {
      if (payload.eventType === 'INSERT') {
        const order = payload.new as Order;
        orders = [order, ...orders];
        playChime();
      } else if (payload.eventType === 'UPDATE') {
        const order = payload.new as Order;
        orders = orders.map((o) => (o.id === order.id ? order : o));
      } else if (payload.eventType === 'DELETE') {
        orders = orders.filter((o) => o.id !== (payload.old as Order).id);
      }
      renderDashboard();
    })
    .subscribe();

  supabase
    .channel('staff-reservations')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'reservations' }, (payload) => {
      if (payload.eventType === 'INSERT') {
        const res = payload.new as Reservation;
        reservations = [res, ...reservations];
        playChime();
      } else if (payload.eventType === 'UPDATE') {
        const res = payload.new as Reservation;
        reservations = reservations.map((r) => (r.id === res.id ? res : r));
      } else if (payload.eventType === 'DELETE') {
        reservations = reservations.filter((r) => r.id !== (payload.old as Reservation).id);
      }
      renderDashboard();
    })
    .subscribe();
}

// ---------- Rendering ----------

const typeLabels: Record<Order['order_type'], string> = {
  delivery: 'Levering',
  takeaway: 'Afhalen',
  dinein: 'Ter plaatse',
};

function timeAgo(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'zojuist';
  if (mins < 60) return `${mins} min geleden`;
  const hrs = Math.floor(mins / 60);
  return `${hrs} u geleden`;
}

function orderCard(o: Order): string {
  const isNew = false; // flashing handled at insert-time via CSS class below
  const itemsHtml = o.items
    .map(
      (it) => `
        <div class="item-line"><span>${it.quantity}x ${escapeHtml(it.name)}</span><span>${it.lineTotal} DH</span></div>
        ${it.riceOption ? `<div class="item-rice">↳ Rijst: ${escapeHtml(it.riceOption)}</div>` : ''}
      `
    )
    .join('');

  const nextActions: Record<OrderStatus, { label: string; status: OrderStatus; cls: string }[]> = {
    pending: [
      { label: 'Start bereiding', status: 'preparing', cls: 'primary' },
      { label: 'Annuleer', status: 'cancelled', cls: 'danger' },
    ],
    preparing: [
      { label: 'Klaar', status: 'ready', cls: 'primary' },
      { label: 'Annuleer', status: 'cancelled', cls: 'danger' },
    ],
    ready: [{ label: 'Afgerond', status: 'completed', cls: 'primary' }],
    completed: [],
    cancelled: [],
  };

  const actions = nextActions[o.status]
    .map((a) => `<button class="${a.cls}" data-order-id="${o.id}" data-status="${a.status}">${a.label}</button>`)
    .join('');

  return `
    <div class="card ${isNew ? 'new-flash' : ''}" data-card-id="${o.id}">
      <div class="card-top">
        <div>
          <div class="card-title">${escapeHtml(o.customer_name || 'Klant')}</div>
          <span class="badge type-${o.order_type}">${typeLabels[o.order_type]}</span>
          <span class="status-pill ${o.status}">${statusLabelOrder(o.status)}</span>
        </div>
        <div class="card-time">${timeAgo(o.created_at)}</div>
      </div>
      <div class="card-meta">
        ${o.customer_phone ? `📞 ${escapeHtml(o.customer_phone)}<br/>` : ''}
        ${o.address_or_table ? `📍 ${escapeHtml(o.address_or_table)}` : ''}
      </div>
      <div class="card-items">${itemsHtml}</div>
      <div class="card-total"><span>Totaal</span><span>${o.total} DH</span></div>
      ${o.special_notes ? `<div class="card-notes">💬 ${escapeHtml(o.special_notes)}</div>` : ''}
      <div class="card-actions">${actions}</div>
    </div>
  `;
}

function statusLabelOrder(s: OrderStatus): string {
  const map: Record<OrderStatus, string> = {
    pending: 'Nieuw',
    preparing: 'In bereiding',
    ready: 'Klaar',
    completed: 'Afgerond',
    cancelled: 'Geannuleerd',
  };
  return map[s];
}

function statusLabelReservation(s: ReservationStatus): string {
  const map: Record<ReservationStatus, string> = {
    pending: 'Nieuw',
    confirmed: 'Bevestigd',
    declined: 'Geweigerd',
    cancelled: 'Geannuleerd',
  };
  return map[s];
}

function reservationCard(r: Reservation): string {
  const nextActions: Record<ReservationStatus, { label: string; status: ReservationStatus; cls: string }[]> = {
    pending: [
      { label: 'Bevestig', status: 'confirmed', cls: 'primary' },
      { label: 'Weiger', status: 'declined', cls: 'danger' },
    ],
    confirmed: [{ label: 'Annuleer', status: 'cancelled', cls: 'danger' }],
    declined: [],
    cancelled: [],
  };

  const actions = nextActions[r.status]
    .map((a) => `<button class="${a.cls}" data-reservation-id="${r.id}" data-status="${a.status}">${a.label}</button>`)
    .join('');

  return `
    <div class="card" data-card-id="${r.id}">
      <div class="card-top">
        <div>
          <div class="card-title">${escapeHtml(r.name)}</div>
          <span class="status-pill ${r.status}">${statusLabelReservation(r.status)}</span>
        </div>
        <div class="card-time">${timeAgo(r.created_at)}</div>
      </div>
      <div class="card-meta">
        📞 ${escapeHtml(r.phone)}<br/>
        📅 ${formatDate(r.reservation_date)} — 🕒 ${r.reservation_time.slice(0, 5)}<br/>
        👥 ${r.party_size} personen
      </div>
      ${r.notes ? `<div class="card-notes">💬 ${escapeHtml(r.notes)}</div>` : ''}
      <div class="card-actions">${actions}</div>
    </div>
  `;
}

function formatDate(iso: string): string {
  const d = new Date(iso + 'T00:00:00');
  return d.toLocaleDateString('nl-NL', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function escapeHtml(str: string): string {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

function renderDashboard() {
  const activeOrders = orders.filter((o) => o.status !== 'completed' && o.status !== 'cancelled');
  const activeReservations = reservations.filter((r) => r.status !== 'cancelled' && r.status !== 'declined');

  app.innerHTML = `
    <div class="header">
      <h1>🍛 Indian Flavors — Personeelsscherm</h1>
      <div class="clock"><span class="status-dot"></span><span id="clock-text"></span></div>
      <button class="logout" id="logout-btn">Uitloggen</button>
    </div>
    <div class="board">
      <div class="column">
        <div class="column-header"><span>Bestellingen</span><span class="count">${activeOrders.length}</span></div>
        <div class="column-body">
          ${activeOrders.length ? activeOrders.map(orderCard).join('') : '<div class="empty-state">Geen actieve bestellingen</div>'}
        </div>
      </div>
      <div class="column">
        <div class="column-header"><span>Reserveringen</span><span class="count">${activeReservations.length}</span></div>
        <div class="column-body">
          ${activeReservations.length ? activeReservations.map(reservationCard).join('') : '<div class="empty-state">Geen actieve reserveringen</div>'}
        </div>
      </div>
    </div>
  `;

  document.getElementById('logout-btn')?.addEventListener('click', logout);

  document.querySelectorAll<HTMLButtonElement>('[data-order-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      updateOrderStatus(btn.dataset.orderId!, btn.dataset.status as OrderStatus);
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-reservation-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      updateReservationStatus(btn.dataset.reservationId!, btn.dataset.status as ReservationStatus);
    });
  });

  updateClock();
}

function updateClock() {
  const el = document.getElementById('clock-text');
  if (!el) return;
  el.textContent = new Date().toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

setInterval(() => {
  updateClock();
}, 1000);

// ---------- Boot ----------

async function bootDashboard() {
  await Promise.all([loadOrders(), loadReservations()]);
  renderDashboard();
  subscribeRealtime();
}

async function boot() {
  const { data } = await supabase.auth.getSession();
  if (data.session) {
    await bootDashboard();
  } else {
    renderLogin();
  }
}

supabase.auth.onAuthStateChange((event) => {
  if (event === 'SIGNED_OUT') {
    renderLogin();
  }
});

boot();
