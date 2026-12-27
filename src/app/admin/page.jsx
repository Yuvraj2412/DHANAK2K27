'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { MotionConfig } from 'framer-motion';
import {
  ChevronDown,
  ChevronUp,
  Search,
  ShieldCheck,
  LogOut,
  LogIn,
  Users,
  ListChecks,
  ScrollText,
  BedDouble,
  CalendarClock,
  CalendarCheck2,
  DoorOpen,
  Sparkles,
  Lock,
  UtensilsCrossed,
  ArrowUpDown,
  RefreshCw,
  Layers,
  Pencil,
  QrCode,
  FileSpreadsheet,
  Award,
  ShoppingBag,
} from 'lucide-react';
import CertificateManager from './components/CertificateManager';
import { getPromos, DEFAULT_PROMOS } from '@/lib/promoStore';
import { DHANAK_WORKSHOPS } from '@/lib/dhanakWorkshops';
import { DHANAK_EVENTS } from '@/lib/dhanakEvents';
import { groupBySection } from '../lib/groupBySection';
import { FOOD_ADDONS, STAY_DATES } from '../accommodation/merchData';
import QrScanner from '../components/QrScanner';
import useBodyScrollLock from '../hooks/useBodyScrollLock';
import { downloadAsExcel } from '@/lib/exportExcel';
import { labelWithDates, paidItemDates } from '@/lib/paidItemDates';
import { DAY_PASSES } from '../data/festivalDays';

const ADMIN_HEADER = 'x-admin-callsign';

// Kept fresh by AdminDashboard's auth-state subscription (module-level, same
// pattern as CATALOG below) so every admin fetch can attach the current
// Supabase access token without threading it through every call site. The
// server re-checks this token's is_admin status on every request — the
// callsign header alone is not enough (see src/lib/adminAuth.js).
let ADMIN_TOKEN = null;

function adminHeaders(session, extra = {}) {
  return {
    [ADMIN_HEADER]: session.callsign,
    ...(ADMIN_TOKEN ? { Authorization: `Bearer ${ADMIN_TOKEN}` } : {}),
    ...extra,
  };
}

// Pre-seeded from the official Dhanak 2027 catalog so filters and badges
// work immediately on frame 1, then merged with live /api/admin/catalog rows.
const INITIAL_CATALOG = [
  ...DHANAK_WORKSHOPS.map((w) => ({
    id: String(w.id),
    kind: 'workshop',
    title: w.title,
    section: w.section || 'Workshops',
    sectionColor: w.sectionColor || w.accentColor || '#FF6B00',
  })),
  ...DHANAK_EVENTS.map((e) => ({
    id: String(e.id),
    kind: 'event',
    title: e.title,
    section: e.section || 'Events',
    sectionColor: e.sectionColor || e.accentColor || '#FFB300',
  })),
];
let CATALOG = [...INITIAL_CATALOG];
let WORKSHOP_IDS = new Set(DHANAK_WORKSHOPS.map((w) => String(w.id)));
let EVENT_IDS = new Set(DHANAK_EVENTS.map((e) => String(e.id)));
const FOOD_ADDON_IDS = new Set(FOOD_ADDONS.map((f) => f.id));
const DAY_PASS_LABELS = new Map(DAY_PASSES.map((pass) => [pass.id, pass.title]));
const DAY_PASS_IDS = new Set(DAY_PASS_LABELS.keys());

function findCatalogItem(id) {
  return CATALOG.find((c) => c.id === String(id));
}

// Some imported bookings only ever had a raw TiQR export string as their
// title (e.g. numbered workshop tickets whose real name isn't known on our
// side) — clean that up into something presentable instead of the messy
// original export text.
function cleanItemTitle(item) {
  const raw = item.title || item.internal_id || '';
  const workshopIdMatch = raw.match(/Workshops-\s*Conscientia 2026\s*\(id-(\d+)\)/i);
  if (workshopIdMatch) return `Workshop #${workshopIdMatch[1]}`;
  const eventMatch = raw.match(/^events?\s*-\s*conscientia 2026\s*-?\s*(.*)$/i);
  if (eventMatch && eventMatch[1]) return eventMatch[1].trim();
  return raw;
}

const FOOD_LABELS = Object.fromEntries(FOOD_ADDONS.map((f) => [f.id, f.label]));

// Splits a user's paid ids into separate workshop/event/food buckets with
// readable titles, for showing as distinct fields instead of one lumped
// "Tickets:" string.
// Ids that are known-and-intentionally excluded from the Workshops/Events
// buckets (they're surfaced elsewhere — food row, accommodation status,
// merch_selection, or aren't real catalog products at all).
const NON_CATALOG_PAID_IDS = new Set(['accommodation', 'delivery']);
function isKnownNonCatalogId(id) {
  return (
    NON_CATALOG_PAID_IDS.has(id) ||
    FOOD_ADDON_IDS.has(id) ||
    id.startsWith('merch-') ||
    id.startsWith('legacy_')
  );
}

// Any paid id has to fall in the workshop/event catalog, a known non-catalog
// bucket (food/accommodation/merch/legacy), or it's an orphan — a real
// payment whose catalog_items row got deleted/renamed after people already
// paid for it (e.g. 'mun_pc'). Silently dropping those would hide real paid
// bookings from admins reconciling payments, so they're surfaced in their
// own bucket instead, titled from the detailed paid-items list when possible.
function paidBuckets(user) {
  const ids = paidIds(user).map(String);
  const workshops = ids.filter((id) => WORKSHOP_IDS.has(id)).map((id) => findCatalogItem(id)?.title || id);
  const events = registeredEventIds(user).map((id) => findCatalogItem(id)?.title || id);
  const dayPasses = ids.filter((id) => DAY_PASS_IDS.has(id)).map((id) => DAY_PASS_LABELS.get(id));
  const itemsPaid = Array.isArray(user.registration?.details?.items_paid) ? user.registration.details.items_paid : [];
  const food = ids
    .filter((id) => FOOD_ADDON_IDS.has(id))
    .map((id) => labelWithDates(FOOD_LABELS[id] || id, itemsPaid, id));
  const other = ids
    .filter(
      (id) =>
        !WORKSHOP_IDS.has(id) &&
        !EVENT_IDS.has(id) &&
        !DAY_PASS_IDS.has(id) &&
        !isKnownNonCatalogId(id)
    )
    .map((id) => {
      const paidItem = itemsPaid.find((it) => it.internal_id === id);
      return paidItem ? `${cleanItemTitle(paidItem)} (${id})` : id;
    });
  return { workshops, events, dayPasses, food, other };
}

const STAY_DATE_LABELS = Object.fromEntries(STAY_DATES.map((d) => [d.id, d.label]));

// Registrants list is dense enough that the full "2026-10-29" (or even
// "Oct 29") clutters every row — everyone already knows the month, so just
// the day-of-month number is enough to tell dates apart.
function shortDay(dateId) {
  const m = String(dateId).match(/-(\d{1,2})$/);
  return m ? String(Number(m[1])) : dateId;
}

function dateSuffix(cartRow) {
  const dates = cartRow?.item_data?.details?.dates;
  if (!Array.isArray(dates) || dates.length === 0) return '';
  const labels = dates.map((d) => shortDay(d)).join('/');
  return ` (${labels})`;
}

function cartSummary(cartItems) {
  if (!cartItems || cartItems.length === 0) return '—';
  const labels = [];
  for (const c of cartItems) {
    if (FOOD_ADDON_IDS.has(c.item_key)) {
      labels.push(`${FOOD_LABELS[c.item_key] || c.item_key}${dateSuffix(c)}`);
      continue;
    }
    if (c.item_key === 'accommodation') {
      labels.push(`Accommodation${dateSuffix(c)}`);
      continue;
    }
    labels.push(c.item_key);
  }
  return labels.join(', ') || '—';
}

// The TiQR webhook books one line per cart item and writes every paid
// item's id (workshop/event AND accommodation/food/merch/delivery) into
// registrations.workshop_ids once payment_status is 'paid' — despite the
// generic column name, this is the authoritative "what did this person
// actually pay for" list. cart_items, by contrast, is just what's currently
// sitting in someone's cart and may include unpaid/abandoned items, so it
// must never feed the counts/filters/stats below — only a separate
// "in cart" reveal.
function paidIds(user) {
  if (user.registration?.payment_status !== 'paid') return [];
  return Array.isArray(user.registration?.workshop_ids) ? user.registration.workshop_ids : [];
}

function registeredEventIds(user) {
  const status = user.registration?.payment_status;
  if (status !== 'paid' && status !== 'team') return [];
  const ids = Array.isArray(user.registration?.workshop_ids) ? user.registration.workshop_ids : [];
  return ids
    .filter((id) => EVENT_IDS.has(String(id)))
    .map(String);
}

function hasEventReg(user) {
  return registeredEventIds(user).length > 0;
}

function hasWorkshopReg(user) {
  return paidIds(user).some((id) => WORKSHOP_IDS.has(String(id)));
}

function hasDayPass(user) {
  return paidIds(user).some((id) => DAY_PASS_IDS.has(String(id)));
}

function hasAccommodation(user) {
  if (user.accommodation_room || user.accommodation_booked) return true;
  return paidIds(user).some((id) => String(id) === 'accommodation');
}

function hasFood(user) {
  return paidIds(user).some((id) => FOOD_ADDON_IDS.has(String(id)));
}

// Earliest stay date across a user's paid food/accommodation items (ids are
// ISO dates, e.g. "2026-10-29", so plain string sort is chronological). Items
// still needing day selection have no dates yet and sort last.
function stayDates(user) {
  const items = user.registration?.details?.items_paid;
  if (!Array.isArray(items)) return [];
  return items
    .filter((i) => FOOD_ADDON_IDS.has(i.internal_id) || i.internal_id === 'accommodation')
    .flatMap((i) => (Array.isArray(i.dates) ? i.dates : []));
}

// Earliest stay date across a user's paid food/accommodation items (ids are
// ISO dates, e.g. "2026-10-29", so plain string sort is chronological). Items
// still needing day selection have no dates yet and sort last.
function earliestStayDate(user) {
  const dates = stayDates(user);
  if (dates.length === 0) return null;
  return dates.slice().sort()[0];
}

// Most recent payment time (ms) for a paid registrant: the newest
// items_paid[].recorded_at stamped by the TiQR webhook / save-registration,
// falling back to the registration's updated_at. Unpaid registrants get 0 so
// they sink to the bottom when sorting by recent payment.
function lastPaymentTime(user) {
  const reg = user.registration;
  if (!reg || reg.payment_status !== 'paid') return 0;
  const items = Array.isArray(reg.details?.items_paid) ? reg.details.items_paid : [];
  let latest = 0;
  for (const it of items) {
    const t = Date.parse(it?.recorded_at || '');
    if (Number.isFinite(t) && t > latest) latest = t;
  }
  if (!latest) {
    const t = Date.parse(reg.updated_at || reg.created_at || '');
    latest = Number.isFinite(t) ? t : 0;
  }
  return latest;
}

function foodBreakdown(users) {
  const counts = { breakfast: 0, lunch: 0, dinner: 0 };
  for (const u of users) {
    const ids = paidIds(u).map(String);
    if (ids.includes('breakfast')) counts.breakfast += 1;
    if (ids.includes('lunch')) counts.lunch += 1;
    if (ids.includes('dinner')) counts.dinner += 1;
  }
  return counts;
}

function accommodationStatus(user) {
  if (user.accommodation_booked || paidIds(user).some((id) => String(id) === 'accommodation')) {
    return { label: 'Booked', tone: 'booked' };
  }
  const inCart = (user.cart_items || []).some((c) => c.item_key === 'accommodation');
  if (inCart) return { label: 'In cart, not yet paid', tone: 'pending' };
  return { label: 'Not booked yet', tone: 'none' };
}

// Paid accommodation nights, e.g. "Oct 29, Oct 30" — or a note when it's paid
// but the nights haven't been picked yet. Empty when not booked.
function accommodationDates(user) {
  const itemsPaid = Array.isArray(user.registration?.details?.items_paid) ? user.registration.details.items_paid : [];
  const { booked, dates } = paidItemDates(itemsPaid, 'accommodation');
  if (dates.length) return dates.join(', ');
  return booked ? 'date not chosen' : '';
}

// Unpaid/in-progress cart contents — shown separately from the paid summary,
// behind an explicit reveal, never folded into counts or filters.
function inCartSummary(cartItems) {
  return cartSummary(cartItems);
}

export default function AdminPage() {
  const [session, setSession] = useState(null); // { name, role, callsign }
  const [checkingSession, setCheckingSession] = useState(true);
  const [codeword, setCodeword] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [authBusy, setAuthBusy] = useState(false);

  // Restore an existing standalone admin session cookie on load/refresh
  useEffect(() => {
    let active = true;
    fetch('/api/admin/login', { cache: 'no-store' })
      .then((res) => res.json().catch(() => ({})))
      .then((data) => {
        if (!active) return;
        if (data?.success && data?.callsign) {
          ADMIN_TOKEN = data.token || null;
          setSession({ callsign: data.callsign, name: data.name, role: data.role });
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setCheckingSession(false);
      });
    return () => {
      active = false;
    };
  }, []);

  // Lock browser Back navigation on /admin so pressing Back stays on /admin
  // until the user explicitly navigates via the address bar (e.g. localhost:3000).
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const savedState = window.history.state
      ? { ...window.history.state, adminLock: true }
      : { adminLock: true };
    window.history.pushState(savedState, '', '/admin');

    const handlePopState = (event) => {
      event.stopImmediatePropagation();
      window.history.pushState(savedState, '', '/admin');
    };

    window.addEventListener('popstate', handlePopState, { capture: true });
    return () => {
      window.removeEventListener('popstate', handlePopState, { capture: true });
    };
  }, []);

  const handleLogin = async (e) => {
    e.preventDefault();
    setAuthError('');
    setAuthBusy(true);
    try {
      const trimmed = codeword.trim();
      if (!trimmed || !password) {
        setAuthError('Codeword/callsign and password are required.');
        return;
      }
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ callsign: trimmed, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        setAuthError(data.message || 'Invalid codeword or password.');
        return;
      }
      ADMIN_TOKEN = data.token || null;
      const sessionData = { callsign: data.callsign, name: data.name, role: data.role };
      setSession(sessionData);
      setPassword('');
    } finally {
      setAuthBusy(false);
    }
  };

  if (!session) {
    return (
      <MotionConfig reducedMotion="always">
        <div className="admin-no-anim relative min-h-dvh overflow-hidden bg-[#030508] text-white">
          <div className="relative z-10 mx-auto max-w-sm px-6 pt-20 pb-24">
            <div className="rounded-2xl border border-orange-500/25 bg-[#0C0A09] p-6 sm:p-8 shadow-xl">
              <div className="mb-4 flex items-center gap-2">
                <Lock size={14} className="text-orange-400" />
                <p className="section-eyebrow">Restricted</p>
              </div>
              <h1 className="section-heading mb-6 text-3xl">
                Admin Access
              </h1>
              {checkingSession ? (
                <p className="text-sm text-white/50">Checking admin session…</p>
              ) : (
                <form onSubmit={handleLogin} className="space-y-4">
                  <div>
                    <label className="mb-1.5 block text-[10px] uppercase tracking-[0.2em] text-white/40">
                      Codeword / Callsign
                    </label>
                    <input
                      type="text"
                      required
                      value={codeword}
                      onChange={(e) => setCodeword(e.target.value)}
                      className="w-full rounded-lg border border-white/15 bg-black/40 px-4 py-2.5 text-sm outline-none focus:border-orange-500/60"
                      placeholder="yeah that one..,"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-[10px] uppercase tracking-[0.2em] text-white/40">
                      Password
                    </label>
                    <input
                      type="password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full rounded-lg border border-white/15 bg-black/40 px-4 py-2.5 text-sm outline-none focus:border-orange-500/60"
                      placeholder="••••••••"
                    />
                  </div>
                  {authError && (
                    <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
                      {authError}
                    </p>
                  )}
                  <button type="submit" disabled={authBusy} className="btn-primary w-full">
                    {authBusy ? 'Verifying…' : 'Enter'}
                  </button>
                </form>
              )}
            </div>
          </div>
        </div>
      </MotionConfig>
    );
  }

  return (
    <MotionConfig reducedMotion="always">
      <div className="admin-no-anim min-h-dvh bg-[#030508]">
        <AdminDashboard
          session={session}
          onLogout={() => {
            ADMIN_TOKEN = null;
            setSession(null);
          }}
        />
      </div>
    </MotionConfig>
  );
}

const TABS = [
  { key: 'registrants', label: 'Registrants', icon: Users },
  { key: 'certificates', label: 'Certificates', icon: Award },
  { key: 'checkin', label: 'Check In', icon: QrCode },
  { key: 'catalog', label: 'Catalog', icon: Layers },
  { key: 'promo', label: 'Promo', icon: Sparkles },
  { key: 'logs', label: 'Logs', icon: ScrollText },
];

const PROMO_FIELDS = [
  { key: 'badge_label', label: 'Badge Label' },
  { key: 'heading', label: 'Heading' },
  { key: 'price', label: 'Price' },
  { key: 'link', label: 'Link' },
  { key: 'image_front', label: 'Front Image URL' },
  { key: 'image_back', label: 'Back Image URL' },
];

// Fields the catalog edit form can write — kept in sync with
// EDITABLE_FIELDS in /api/admin/catalog/route.js. `id`, price, and any
// ticket/payment-derived data are deliberately absent: catalog item ids are
// also what /src/lib/ticketCatalog.js keys ticket ids off of, so they (and
// price) must never change from this UI.
const CATALOG_TEXT_FIELDS = [
  { key: 'title', label: 'Title' },
  { key: 'subtitle', label: 'Subtitle' },
  { key: 'type', label: 'Type' },
  { key: 'section', label: 'Section' },
  { key: 'section_color', label: 'Section Color', hint: '#ff6b00', color: true },
  { key: 'duration', label: 'Duration (days)' },
  { key: 'seats', label: 'Seats' },
  { key: 'group_size', label: 'Group Size (1 = individual, no team required)' },
  { key: 'eligibility', label: 'Eligibility' },
  { key: 'venue', label: 'Venue' },
  { key: 'event_date', label: 'Date', hint: 'e.g. 18 Mar 2027' },
  { key: 'timing', label: 'Time', hint: 'e.g. 4:00 PM' },
  { key: 'prize_pool', label: 'Prize Pool', hint: 'e.g. ₹50,000' },
  {
    key: 'strike_price',
    label: 'Fake Original Price (marketing only — shown struck through next to the real price)',
    hint: 'e.g. ₹1,499',
  },
  { key: 'image', label: 'Image URL', hint: 'https://…' },
  { key: 'badge_icon', label: 'Badge URL', hint: 'https://… (or an emoji)' },
  { key: 'accent_color', label: 'Accent Color', color: true },
  { key: 'format', label: 'Format' },
  { key: 'certificate', label: 'Certificate' },
  { key: 'brochure_url', label: 'Brochure URL' },
];

// Stored as jsonb arrays in the DB, but edited here as a single plain-text
// block (one line per item) rather than chips — only Coordinator Access
// below needs true multi-value chip editing.
const CATALOG_TEXTAREA_FIELDS = [
  { key: 'description', label: 'Description' },
  { key: 'about_extra', label: 'About (one per line)' },
  { key: 'highlights', label: 'Highlights (one per line)' },
  { key: 'requirements', label: 'Requirements (one per line)' },
  { key: 'tags', label: 'Tags (one per line)' },
];

// Keys within CATALOG_TEXTAREA_FIELDS that the DB stores as a jsonb array —
// split back into an array (one entry per non-empty line) on save.
const TEXTAREA_LIST_KEYS = new Set(['about_extra', 'highlights', 'requirements', 'tags']);

// List-shaped fields, edited as chips (type + Enter to add). Coordinator
// Access is the one field that genuinely needs multiple values.
const CATALOG_LIST_FIELDS = [
  { key: 'access', label: 'Coordinator Access — DHN-IDs (never shown publicly; grants /data visibility)' },
];

// Rendered with dedicated color-stop pickers instead of a plain text input.
const CATALOG_COLOR_FIELDS = [
  { key: 'glow_color', label: 'Glow Color' },
  { key: 'foil_gradient', label: 'Foil Gradient' },
];

const FILTERS = [
  { key: 'event', label: 'Has Event', icon: Sparkles, test: hasEventReg },
  { key: 'workshop', label: 'Has Workshop', icon: ListChecks, test: hasWorkshopReg },
  { key: 'food', label: 'Has Food', icon: UtensilsCrossed, test: hasFood },
  { key: 'accommodation', label: 'Has Accommodation', icon: BedDouble, test: hasAccommodation },
];

function AdminDashboard({ session, onLogout }) {
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [eventSearch, setEventSearch] = useState('');
  const [expanded, setExpanded] = useState(null);
  const [tab, setTab] = useState('registrants'); // 'registrants' | 'logs' | 'admins'
  const [activeFilters, setActiveFilters] = useState([]); // ['event','workshop','food','accommodation']
  const [foodSort, setFoodSort] = useState(false);
  // Cycles through 'default' -> each STAY_DATES id -> back to 'default'.
  // A specific date pulls registrants staying/eating on that date to the
  // top (still earliest-date-first among themselves), rather than the old
  // plain boolean "sort by earliest date" toggle.
  const [dateSort, setDateSort] = useState('default');
  // When on, registrants who paid most recently are shown first.
  const [paymentTimeSort, setPaymentTimeSort] = useState(false);
  const cycleDateSort = () => {
    setDateSort((cur) => {
      if (cur === 'default') return STAY_DATES[0]?.id || 'default';
      const idx = STAY_DATES.findIndex((d) => d.id === cur);
      return idx === -1 || idx === STAY_DATES.length - 1 ? 'default' : STAY_DATES[idx + 1].id;
    });
  };
  const [logs, setLogs] = useState([]);
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsError, setLogsError] = useState('');
  const [logsLoaded, setLogsLoaded] = useState(false);
  const [logFilter, setLogFilter] = useState('changes'); // 'all' | 'changes' | 'login' | 'logout'
  const [loggingOut, setLoggingOut] = useState(false);
  const [catalogVersion, setCatalogVersion] = useState(0);

  // Refreshed on mount AND every time users reload (see loadUsers below) —
  // otherwise a workshop/event added mid-session stays absent from
  // WORKSHOP_IDS/EVENT_IDS, and a registrant who paid for it shows up with
  // that item silently missing from their Workshops/Events buckets.
  //
  // Uses /api/admin/catalog (every ticket row, filled in or not) rather than
  // catalogStore.getCatalog — that helper is the public-site view and drops
  // any ticket whose catalog_items content isn't filled in yet. A registrant
  // who paid for such an item would otherwise never get a WORKSHOP_IDS/
  // EVENT_IDS match, so their Participants section (and Workshops/Events
  // buckets) would silently never render, even for an admin.
  const loadCatalogSets = async () => {
    const res = await fetch('/api/admin/catalog', { headers: adminHeaders(session), cache: 'no-store' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) return;
    const items = data.data || [];
    const byId = new Map(INITIAL_CATALOG.map((c) => [c.id, c]));
    for (const c of items) {
      const id = String(c.id);
      const prev = byId.get(id);
      byId.set(id, {
        ...(prev || {}),
        ...c,
        id,
        title: c.title || prev?.title || id,
        section: c.section || prev?.section || (c.kind === 'workshop' ? 'Workshops' : 'Events'),
        sectionColor: c.section_color || c.sectionColor || prev?.sectionColor,
      });
    }
    const merged = Array.from(byId.values());
    CATALOG = merged;
    WORKSHOP_IDS = new Set(merged.filter((c) => c.kind === 'workshop').map((c) => String(c.id)));
    EVENT_IDS = new Set(merged.filter((c) => c.kind === 'event').map((c) => String(c.id)));
    setCatalogVersion((v) => v + 1);
  };

  useEffect(() => {
    loadCatalogSets();
  }, []);

  const [catalogItems, setCatalogItems] = useState([]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState('');
  const [catalogLoaded, setCatalogLoaded] = useState(false);
  const [expandedCatalogId, setExpandedCatalogId] = useState(null);
  const [catalogKindFilter, setCatalogKindFilter] = useState('all'); // 'all' | 'workshop' | 'event'

  const [promos, setPromos] = useState(null);
  const [promoLoaded, setPromoLoaded] = useState(false);

  const loadPromo = async () => {
    const data = await getPromos();
    setPromos(data);
    setPromoLoaded(true);
  };

  useEffect(() => {
    if (tab === 'promo' && !promoLoaded) loadPromo();
  }, [tab, promoLoaded]);

  const [toasts, setToasts] = useState([]);
  const pushToast = (message, tone = 'ok') => {
    const id = Date.now() + Math.random();
    setToasts((cur) => [...cur, { id, message, tone }]);
    setTimeout(() => setToasts((cur) => cur.filter((t) => t.id !== id)), 3200);
  };

  const loadCatalog = async () => {
    setCatalogLoading(true);
    setCatalogError('');
    try {
      const res = await fetch('/api/admin/catalog', {
        headers: adminHeaders(session),
        cache: 'no-store',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setCatalogError(data.message || 'Failed to load catalog.');
        return;
      }
      setCatalogItems(data.data || []);
      setCatalogLoaded(true);
    } finally {
      setCatalogLoading(false);
    }
  };

  // Reorders one item within its own kind (workshop/event). sort_order is a
  // plain `integer not null default 0` column, and most rows still sit at
  // that default — a fractional-midpoint swap doesn't work here (ties at 0
  // mean "the neighbor" and "the one beyond it" are often the same value,
  // and a non-integer write is rejected by the column type anyway). Instead,
  // splice the moved item into its new position and renumber the whole
  // kind's list to clean multiples of 10 in that order — always correct
  // regardless of whatever mess the existing values were in.
  const moveCatalogOrder = async (item, dir) => {
    const kindList = catalogItems.filter((c) => c.kind === item.kind && c.title);
    const idx = kindList.findIndex((c) => c.id === item.id);
    const targetIdx = dir === 'up' ? idx - 1 : idx + 1;
    if (idx === -1 || targetIdx < 0 || targetIdx >= kindList.length) return;

    const reordered = kindList.slice();
    const [moved] = reordered.splice(idx, 1);
    reordered.splice(targetIdx, 0, moved);

    const results = await Promise.all(
      reordered.map((c, i) =>
        fetch('/api/admin/catalog', {
          method: 'PATCH',
          headers: adminHeaders(session, { 'Content-Type': 'application/json' }),
          body: JSON.stringify({ id: c.id, kind: c.kind, fields: { sort_order: i * 10 } }),
        }).then((res) => res.json().catch(() => ({})))
      )
    );
    if (results.some((r) => !r.success)) {
      pushToast?.('Failed to reorder — some items may not have saved.', 'error');
    }
    loadCatalog();
  };

  useEffect(() => {
    if (tab === 'catalog' && !catalogLoaded) loadCatalog();
  }, [tab, catalogLoaded]);

  const loadLogs = async () => {
    setLogsLoading(true);
    setLogsError('');
    try {
      const res = await fetch('/api/admin/logs', {
        headers: adminHeaders(session),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setLogsError(data.message || 'Failed to load logs.');
        return;
      }
      setLogs(data.data || []);
      setLogsLoaded(true);
    } finally {
      setLogsLoading(false);
    }
  };

  useEffect(() => {
    if (tab === 'logs' && !logsLoaded) loadLogs();
  }, [tab, logsLoaded]);

  const loadUsers = async () => {
    setLoading(true);
    setError('');
    try {
      const [res] = await Promise.all([
        fetch('/api/admin/users', { headers: adminHeaders(session), cache: 'no-store' }),
        loadCatalogSets(),
      ]);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.message || 'Failed to load users.');
        return;
      }
      setUsers(data.data || []);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadUsers();
  }, []);

  const [refreshing, setRefreshing] = useState(false);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      if (tab === 'logs') await loadLogs();
      else if (tab === 'catalog') await loadCatalog();
      else await loadUsers();
    } finally {
      setRefreshing(false);
    }
  };

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await fetch('/api/admin/logout', {
        method: 'POST',
        headers: adminHeaders(session, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ callsign: session.callsign }),
      });
    } catch {
      // ignore network errors — still log the user out locally
    } finally {
      setLoggingOut(false);
      onLogout?.();
    }
  };

  const toggleFilter = (key) => {
    setActiveFilters((prev) => (prev.includes(key) ? prev.filter((f) => f !== key) : [...prev, key]));
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = users;
    if (q) {
      list = list.filter((u) =>
        [
          u.name,
          u.unique_code,
          u.phone,
          u.email,
          u.registration?.details?.unique_code,
          u.registration?.details?.name,
          u.registration?.details?.phone,
          u.college,
          u.gender,
          u.aadhaar_number,
        ].some((v) => String(v || '').toLowerCase().includes(q))
      );
    }
    const eq = eventSearch.trim().toLowerCase();
    if (eq) {
      list = list.filter((u) =>
        [...new Set([...paidIds(u).map(String), ...registeredEventIds(u)])]
          .map(String)
          .some((id) =>
            (findCatalogItem(id)?.title || DAY_PASS_LABELS.get(id) || '').toLowerCase().includes(eq)
          )
      );
    }
    if (activeFilters.length > 0) {
      list = list.filter((u) => {
        return activeFilters.every((f) => {
          const filterDef = FILTERS.find((fd) => fd.key === f);
          return filterDef ? filterDef.test(u) : true;
        });
      });
    }
    if (foodSort) {
      list = list
        .map((u, i) => ({ u, i }))
        .sort((a, b) => {
          const af = hasFood(a.u) ? 0 : 1;
          const bf = hasFood(b.u) ? 0 : 1;
          if (af !== bf) return af - bf;
          return a.i - b.i;
        })
        .map(({ u }) => u);
    }
    if (dateSort !== 'default') {
      list = list
        .map((u, i) => ({ u, i }))
        .sort((a, b) => {
          const ah = stayDates(a.u).includes(dateSort) ? 0 : 1;
          const bh = stayDates(b.u).includes(dateSort) ? 0 : 1;
          if (ah !== bh) return ah - bh;
          const ad = earliestStayDate(a.u);
          const bd = earliestStayDate(b.u);
          if (ad && bd) return ad === bd ? a.i - b.i : ad < bd ? -1 : 1;
          if (ad && !bd) return -1;
          if (!ad && bd) return 1;
          return a.i - b.i;
        })
        .map(({ u }) => u);
    }
    if (paymentTimeSort) {
      list = list.slice().sort((a, b) => lastPaymentTime(b) - lastPaymentTime(a));
    }
    return list;
  }, [users, search, eventSearch, activeFilters, foodSort, dateSort, paymentTimeSort, catalogVersion]);

  const filterCounts = useMemo(() => {
    const counts = {};
    for (const f of FILTERS) counts[f.key] = users.filter(f.test).length;
    return counts;
  }, [users, catalogVersion]);

  const stats = useMemo(() => {
    const food = foodBreakdown(users);
    return {
      workshop: users.filter(hasWorkshopReg).length,
      event: users.filter(hasEventReg).length,
      food: users.filter(hasFood).length,
      foodBreakdown: food,
      accommodation: users.filter(hasAccommodation).length,
    };
  }, [users, catalogVersion]);

  const exportRegistrants = () => {
    // groupMode's "grouped" is filtered's rows re-sliced into one row per
    // (user, item) pair — export whichever the admin is currently looking
    // at, so the file matches what's on screen after search + filters.
    const sourceUsers = groupMode && grouped ? grouped.flatMap((g) => g.cards.map((c) => c.user)) : filtered;
    const rows = sourceUsers.map((u) => {
      const buckets = paidBuckets(u);
      return {
        Name: u.name || '',
        'DHN-ID': u.unique_code || '',
        Email: u.email || '',
        Phone: u.phone || '',
        'Aadhaar Number': u.aadhaar_number || '',
        College: u.college || '',
        City: u.city || '',
        Gender: u.gender || '',
        'Payment Status': u.registration?.payment_status || '',
        'Amount Paid': u.registration?.amount ?? 0,
        Workshops: buckets.workshops.join('; '),
        Events: buckets.events.join('; '),
        'Day Passes': buckets.dayPasses.join('; '),
        Food: buckets.food.join('; '),
        'Other Paid (no catalog match)': buckets.other.join('; '),
        Accommodation: accommodationStatus(u).label,
        'Accommodation Dates': accommodationDates(u),
      };
    });
    downloadAsExcel(rows, 'registrants.xlsx', 'Registrants');
  };

  const exportAccommodation = () => {
    const accommodationUsers = users.filter(hasAccommodation);
    const rows = accommodationUsers.map((u) => ({
      Name: u.name || u.registration?.details?.name || '',
      'DHN-ID': u.unique_code || u.registration?.details?.unique_code || '',
      Email: u.email || '',
      Phone: u.phone || u.registration?.details?.phone || '',
      Gender: u.gender || u.registration?.details?.gender || '',
      College: u.college || u.registration?.details?.college || '',
      City: u.city || u.registration?.details?.city || '',
      'Aadhaar Number': u.aadhaar_number || '',
      Accommodation: accommodationStatus(u).label,
      Room: u.accommodation_room || '',
      'Check-in': u.accommodation_checkin || '',
      'Check-out': u.accommodation_checkout || '',
      'Accommodation Dates': accommodationDates(u),
      'Payment Status': u.registration?.payment_status || '',
      'Amount Paid': u.registration?.amount ?? 0,
    }));
    downloadAsExcel(rows, 'accommodation-registrants.xlsx', 'Accommodation');
  };

  const [exportingTeams, setExportingTeams] = useState(false);

  const exportMerch = () => {
    const merchUsers = users.filter((u) => {
      const ids = paidIds(u).map(String);
      return (
        ids.some((id) => id.startsWith('merch-') || id === 'delivery') ||
        Boolean((u.merch_selection || '').trim())
      );
    });
    if (merchUsers.length === 0) {
      pushToast('No merch orders found to export yet.', 'error');
      return;
    }
    const rows = merchUsers.map((u) => {
      const ids = paidIds(u).map(String);
      const itemsPaid = Array.isArray(u.registration?.details?.items_paid)
        ? u.registration.details.items_paid
        : [];
      const merchLines = itemsPaid.filter((it) =>
        String(it?.internal_id || '').startsWith('merch-')
      );
      const merchItemsSummary =
        merchLines.length > 0
          ? merchLines
              .map((it) => `${cleanItemTitle(it)} x${Number(it.qty) || 1}`)
              .join('; ')
          : ids.filter((id) => id.startsWith('merch-')).join('; ');
      const totalQty =
        merchLines.reduce((sum, it) => sum + (Number(it.qty) || 1), 0) ||
        ids.filter((id) => id.startsWith('merch-')).length;
      const hasDelivery = ids.includes('delivery');
      return {
        Name: u.name || u.registration?.details?.name || '',
        'DHN-ID': u.unique_code || u.registration?.details?.unique_code || '',
        Email: u.email || '',
        Phone: u.phone || u.registration?.details?.phone || '',
        College: u.college || u.registration?.details?.college || '',
        City: u.city || u.registration?.details?.city || '',
        'Merch Items': merchItemsSummary,
        'Merch Selection / Size': u.merch_selection || '',
        'Total Merch Qty': totalQty,
        Delivery: hasDelivery ? 'Yes (Ship)' : 'No (Campus Pickup)',
        'Shipping Address': u.address || '',
        'Payment Status': u.registration?.payment_status || '',
        'Amount Paid': u.registration?.amount ?? 0,
      };
    });
    downloadAsExcel(rows, 'merch-orders.xlsx', 'Merch Orders');
    pushToast(`Exported ${rows.length} merch order(s) to merch-orders.xlsx`);
  };

  const exportTeams = async () => {
    setExportingTeams(true);
    try {
      const res = await fetch('/api/admin/team', {
        headers: adminHeaders(session),
        cache: 'no-store',
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        pushToast(json.message || 'Failed to load team registrations.', 'error');
        return;
      }
      const teamList = Array.isArray(json.data) ? json.data : [];
      if (teamList.length === 0) {
        pushToast('No team registrations found to export yet.', 'error');
        return;
      }
      const nameByCode = json.nameByCode || {};
      const userByCode = new Map(
        users
          .filter((u) => u.unique_code)
          .map((u) => [String(u.unique_code).trim().toUpperCase(), u])
      );
      const countByEvent = new Map();

      const rows = teamList.map((team) => {
        const eventId = String(team.event_id || '');
        const eventTitle = findCatalogItem(eventId)?.title || eventId;
        const teamNo = (countByEvent.get(eventId) || 0) + 1;
        countByEvent.set(eventId, teamNo);

        const leaderCode = String(team.leader_unique_code || '').trim().toUpperCase();
        const leaderUser = userByCode.get(leaderCode) || null;
        const memberCodes = Array.isArray(team.member_codes)
          ? team.member_codes.map((c) => String(c || '').trim().toUpperCase()).filter(Boolean)
          : leaderCode
            ? [leaderCode]
            : [];
        const memberDetails = memberCodes
          .map((c) => {
            const nm = nameByCode[c] || userByCode.get(c)?.name || '';
            return nm ? `${nm} (${c})` : c;
          })
          .join('; ');

        return {
          Event: eventTitle,
          'Event ID': eventId,
          'Team #': `Team ${teamNo}`,
          'Leader Name': nameByCode[leaderCode] || leaderUser?.name || '',
          'Leader DHN-ID': leaderCode,
          'Leader Email': leaderUser?.email || '',
          'Leader Phone': leaderUser?.phone || '',
          'Leader College': leaderUser?.college || '',
          'Team Size': memberCodes.length,
          Status: team.confirmed ? 'Confirmed' : 'Draft',
          'All Member DHN-IDs': memberCodes.join(', '),
          'All Members (Name & DHN-ID)': memberDetails,
          'Created At': team.created_at ? new Date(team.created_at).toLocaleString() : '',
        };
      });

      downloadAsExcel(rows, 'teams-registrations.xlsx', 'Teams');
      pushToast(`Exported ${rows.length} team(s) to teams-registrations.xlsx`);
    } catch (err) {
      pushToast(err?.message || 'Failed to export teams.', 'error');
    } finally {
      setExportingTeams(false);
    }
  };

  const eventFilterActive = activeFilters.includes('event');
  const workshopFilterActive = activeFilters.includes('workshop');
  const groupMode = eventFilterActive || workshopFilterActive;

  const grouped = useMemo(() => {
    if (!groupMode) return null;
    // Build synthetic "cards" — one per matching (user, item) pair — strictly
    // filtered to the active category (Workshops and/or Events) so clicking
    // "Has Event" never mixes in workshops or merch, and vice-versa.
    const rows = [];
    for (const u of filtered) {
      const matchingIds = [];
      if (workshopFilterActive) {
        for (const id of paidIds(u).map(String)) {
          if (WORKSHOP_IDS.has(id)) matchingIds.push(id);
        }
      }
      if (eventFilterActive) {
        for (const id of registeredEventIds(u)) {
          if (!matchingIds.includes(id)) matchingIds.push(id);
        }
      }
      for (const id of matchingIds) {
        const item = findCatalogItem(id);
        rows.push({
          section: item?.section || (WORKSHOP_IDS.has(id) ? 'Workshops' : 'Events'),
          sectionColor: item?.sectionColor,
          user: u,
          itemTitle: item?.title || String(id),
        });
      }
    }
    return groupBySection(rows);
  }, [filtered, groupMode, workshopFilterActive, eventFilterActive, catalogVersion]);

  return (
    <div className="relative min-h-[calc(100dvh-12rem)] overflow-hidden bg-[#030508] text-white">
      <div className="pointer-events-none fixed bottom-6 right-6 z-[200] flex flex-col gap-2">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`rounded-lg border px-4 py-2 text-xs font-medium shadow-lg ${
              t.tone === 'error'
                ? 'border-red-500/40 bg-red-950/90 text-red-200'
                : 'border-orange-500/40 bg-[#1a110a] text-amber-200'
            }`}
          >
            {t.message}
          </div>
        ))}
      </div>
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_80%_50%_at_50%_-20%,rgba(255,69,0,0.12),transparent_55%)]" />
      <div
        className="pointer-events-none absolute inset-0 opacity-[0.04]"
        style={{
          backgroundImage:
            'linear-gradient(rgba(255,255,255,0.06)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.06)_1px,transparent_1px)',
          backgroundSize: '72px 72px',
        }}
      />
      <div className="relative z-10 mx-auto max-w-6xl px-6 pt-8 pb-20">
        <div className="mb-6 rounded-2xl border border-orange-500/25 bg-[#0C0A09] p-5 sm:p-6 shadow-xl">
          <div className="mb-5 flex flex-wrap items-end justify-between gap-4 border-b border-white/10 pb-5">
            <div>
              <p className="section-eyebrow mb-2">Admin Portal</p>
              <h1 className="section-heading text-3xl">
                Welcome, {session.name || session.callsign}
              </h1>
              <p className="mt-1 flex items-center gap-2 text-xs text-white/60">
                <ShieldCheck size={14} className="text-orange-400" />
                {session.role || 'Admin'}
                <span className="text-white/30">·</span>
                <span className="font-mono text-white/50">{session.callsign}</span>
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleRefresh}
                disabled={refreshing}
                title="Refresh"
                aria-label="Refresh"
                className="inline-flex items-center gap-1.5 rounded-full border border-orange-500/40 bg-orange-500/10 px-4 py-2 text-[10px] font-black uppercase tracking-[0.2em] text-amber-300 hover:border-orange-500/60 hover:text-amber-200 disabled:opacity-60"
              >
                <RefreshCw size={13} />
                {refreshing ? 'Refreshing…' : 'Refresh'}
              </button>
              <button
                type="button"
                onClick={handleLogout}
                disabled={loggingOut}
                className="inline-flex items-center gap-1.5 rounded-full border border-red-500/35 bg-red-500/10 px-4 py-2 text-[10px] font-black uppercase tracking-[0.2em] text-red-300 hover:border-red-400/60 hover:text-red-200 disabled:opacity-60"
              >
                <LogOut size={13} />
                {loggingOut ? 'Signing out…' : 'Log Out'}
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {TABS.map(({ key, label, icon: Icon }) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-4 py-2 text-[10px] font-black uppercase tracking-[0.2em] ${
                  tab === key
                    ? 'border-orange-500/70 bg-orange-500/20 text-amber-200'
                    : 'border-white/15 bg-[#161311] text-white/80 hover:border-white/30 hover:text-white'
                }`}
              >
                <Icon size={13} />
                {label}
              </button>
            ))}
          </div>
        </div>

        <div>
          {tab === 'certificates' && (
            <div>
              <CertificateManager
                catalog={CATALOG}
                workshopIds={WORKSHOP_IDS}
                session={session}
                getHeaders={(extra) => adminHeaders(session, extra)}
                pushToast={pushToast}
              />
            </div>
          )}

          {tab === 'checkin' && (
            <div>
              <CheckInPanel
                session={session}
                pushToast={pushToast}
                users={users}
                onCheckedIn={(checkedData) => {
                  if (!checkedData?.unique_code) return;
                  const targetCode = String(checkedData.unique_code).trim().toUpperCase();
                  let matched = false;
                  setUsers((prev) =>
                    prev.map((u) => {
                      if (String(u.unique_code || '').trim().toUpperCase() !== targetCode) return u;
                      matched = true;
                      return {
                        ...u,
                        checked_in_at: checkedData.checked_in_at || new Date().toISOString(),
                      };
                    })
                  );
                  if (!matched) loadUsers();
                }}
              />
            </div>
          )}

          {tab === 'promo' && (
            <div>
              {!promos ? (
                <p className="text-sm text-white/40">Loading…</p>
              ) : (
                <div className="space-y-6">
                  <div>
                    <p className="mb-3 text-[10px] uppercase tracking-[0.2em] text-orange-400/80">
                      Limited Drop — homepage strip
                    </p>
                    <PromoEditor
                      id="limited_drop"
                      promo={promos.limited_drop}
                      session={session}
                      pushToast={pushToast}
                      onSaved={loadPromo}
                    />
                  </div>
                  <div>
                    <p className="mb-3 text-[10px] uppercase tracking-[0.2em] text-orange-400/80">
                      Exclusive — floating notification
                    </p>
                    <PromoEditor
                      id="exclusive"
                      promo={promos.exclusive}
                      session={session}
                      pushToast={pushToast}
                      onSaved={loadPromo}
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'catalog' && (
            <div className="space-y-2">
              <div className="mb-3 flex flex-wrap items-center gap-2">
                {[
                  { key: 'all', label: 'All' },
                  { key: 'workshop', label: 'Workshops' },
                  { key: 'event', label: 'Events' },
                ].map(({ key, label }) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setCatalogKindFilter(key)}
                    className={`rounded-full border px-4 py-1.5 text-[10px] font-black uppercase tracking-[0.2em] transition-colors ${
                      catalogKindFilter === key
                        ? 'border-orange-500/60 bg-orange-500/15 text-amber-200'
                        : 'border-white/10 bg-white/[0.02] text-white/50 hover:border-white/25 hover:text-white/80'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {catalogLoading && <p className="text-sm text-white/40">Loading catalog…</p>}
              {catalogError && (
                <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
                  {catalogError}
                </p>
              )}
              {!catalogLoading && !catalogError && catalogItems.length === 0 && (
                <p className="text-sm text-white/40">No catalog items found.</p>
              )}
              {!catalogLoading &&
                !catalogError &&
                catalogItems
                  .filter((item) => catalogKindFilter === 'all' || item.kind === catalogKindFilter)
                  .map((item) => {
                    const kindList = catalogItems.filter((c) => c.kind === item.kind && c.title);
                    const posInKind = kindList.findIndex((c) => c.id === item.id);
                    return (
                      <CatalogItemRow
                        key={item.id}
                        item={item}
                        session={session}
                        expanded={expandedCatalogId === item.id}
                        onToggle={() =>
                          setExpandedCatalogId((cur) => (cur === item.id ? null : item.id))
                        }
                        onCollapse={() => setExpandedCatalogId(null)}
                        onSaved={loadCatalog}
                        pushToast={pushToast}
                        onMove={item.title ? (dir) => moveCatalogOrder(item, dir) : null}
                        canMoveUp={posInKind > 0}
                        canMoveDown={posInKind !== -1 && posInKind < kindList.length - 1}
                      />
                    );
                  })}
            </div>
          )}

          {tab === 'logs' && (
            <div className="space-y-2">
              <div className="mb-1 flex flex-wrap gap-2">
                {[
                  { key: 'changes', label: 'Changes' },
                  { key: 'all', label: 'All' },
                  { key: 'login', label: 'Logins' },
                  { key: 'logout', label: 'Logouts' },
                ].map(({ key, label }) => {
                  const count =
                    key === 'all'
                      ? logs.length
                      : key === 'changes'
                      ? logs.filter((l) => l.action?.startsWith('update_')).length
                      : logs.filter((l) => l.action === key).length;
                  const active = logFilter === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setLogFilter(key)}
                      className={`rounded-full border px-3 py-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.1em] transition-colors ${
                        active
                          ? 'border-orange-500 bg-gradient-to-r from-orange-500 to-amber-500 text-black shadow-[0_0_0_1px_rgba(255,87,34,0.4)] ring-2 ring-orange-500/70'
                          : 'border-white/15 bg-white/[0.03] text-white/50 hover:border-white/30 hover:text-white'
                      }`}
                    >
                      {label} ({count})
                    </button>
                  );
                })}
              </div>

              {logsLoading && <p className="text-sm text-white/40">Loading logs…</p>}
              {logsError && (
                <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
                  {logsError}
                </p>
              )}
              {!logsLoading && !logsError && logs.length === 0 && (
                <p className="text-sm text-white/40">No admin actions logged yet.</p>
              )}
              {!logsLoading && !logsError && logs.length > 0 && (() => {
                const filteredLogs =
                  logFilter === 'all'
                    ? logs
                    : logFilter === 'changes'
                    ? logs.filter((l) => l.action?.startsWith('update_'))
                    : logs.filter((l) => l.action === logFilter);
                return filteredLogs.length === 0 ? (
                  <p className="text-sm text-white/40">No logs match this filter.</p>
                ) : (
                  filteredLogs.map((log) => <LogRow key={log.id} log={log} />)
                );
              })()}
            </div>
          )}

          {tab === 'registrants' && (
            <div>
              <div className="mb-6 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <StatCard icon={ListChecks} label="Workshops" value={stats.workshop} />
                <StatCard icon={Sparkles} label="Events" value={stats.event} />
                <StatCard
                  icon={UtensilsCrossed}
                  label="Food"
                  value={stats.food}
                  sub={`B ${stats.foodBreakdown.breakfast} · L ${stats.foodBreakdown.lunch} · D ${stats.foodBreakdown.dinner}`}
                />
                <StatCard icon={BedDouble} label="Accommodation" value={stats.accommodation} />
              </div>

              <div className="mb-4 flex flex-wrap items-center gap-3">
                <div className="relative max-w-md flex-1 min-w-[220px]">
                  <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-white/30" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search by name, unique code, or phone…"
                    className="w-full rounded-lg border border-white/15 bg-black/40 py-2.5 pl-9 pr-4 text-sm outline-none transition-colors focus:border-orange-500/30/60"
                  />
                </div>
                <div className="relative max-w-md flex-1 min-w-[220px]">
                  <ListChecks size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-white/30" />
                  <input
                    type="text"
                    value={eventSearch}
                    onChange={(e) => setEventSearch(e.target.value)}
                    placeholder="Search by event or workshop…"
                    className="w-full rounded-lg border border-white/15 bg-black/40 py-2.5 pl-9 pr-4 text-sm outline-none transition-colors focus:border-orange-500/30/60"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setFoodSort((v) => !v)}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-4 py-2 text-[10px] font-black uppercase tracking-[0.2em] transition-colors ${
                    foodSort
                      ? 'border-orange-400 bg-gradient-to-r from-orange-500 to-amber-500 text-black shadow-[0_0_18px_rgba(255,87,34,0.55)] ring-2 ring-orange-500/70'
                      : 'border-white/30 bg-white/[0.08] text-white/90 hover:border-orange-400/70 hover:bg-white/[0.12] hover:text-white'
                  }`}
                >
                  <ArrowUpDown size={13} />
                  {foodSort ? 'Sort: Food First' : 'Sort: Default'}
                </button>
                <button
                  type="button"
                  onClick={cycleDateSort}
                  title="Cycle: default -> each stay date, bringing that date's registrants to the top"
                  className={`inline-flex items-center gap-1.5 rounded-full border px-4 py-2 text-[10px] font-black uppercase tracking-[0.2em] transition-colors ${
                    dateSort !== 'default'
                      ? 'border-orange-400 bg-gradient-to-r from-orange-500 to-amber-500 text-black shadow-[0_0_18px_rgba(255,87,34,0.55)] ring-2 ring-orange-500/70'
                      : 'border-white/30 bg-white/[0.08] text-white/90 hover:border-orange-400/70 hover:bg-white/[0.12] hover:text-white'
                  }`}
                >
                  <CalendarCheck2 size={13} />
                  {dateSort === 'default'
                    ? 'Sort: Default'
                    : `Sort: Date ${STAY_DATES.findIndex((d) => d.id === dateSort) + 1} (${shortDay(dateSort)})`}
                </button>
                <button
                  type="button"
                  onClick={() => setPaymentTimeSort((v) => !v)}
                  title="Show registrants who paid most recently at the top"
                  className={`inline-flex items-center gap-1.5 rounded-full border px-4 py-2 text-[10px] font-black uppercase tracking-[0.2em] transition-colors ${
                    paymentTimeSort
                      ? 'border-orange-400 bg-gradient-to-r from-orange-500 to-amber-500 text-black shadow-[0_0_18px_rgba(255,87,34,0.55)] ring-2 ring-orange-500/70'
                      : 'border-white/30 bg-white/[0.08] text-white/90 hover:border-orange-400/70 hover:bg-white/[0.12] hover:text-white'
                  }`}
                >
                  <CalendarClock size={13} />
                  {paymentTimeSort ? 'Sort: Recent Payments First' : 'Sort: Payment Time'}
                </button>
                <button
                  type="button"
                  onClick={exportRegistrants}
                  title="Download the currently searched/filtered registrants as an Excel file"
                  className="inline-flex items-center gap-1.5 rounded-full border border-orange-400/40 bg-gradient-to-r from-orange-500 to-amber-500/10 px-4 py-2 text-[10px] font-black uppercase tracking-[0.2em] text-amber-300 transition-colors hover:border-orange-400 hover:bg-gradient-to-r from-orange-500 to-amber-500/20"
                >
                  <FileSpreadsheet size={13} />
                  Download as Excel
                </button>
                <button
                  type="button"
                  onClick={exportAccommodation}
                  title="Download all accommodation registrants with attendee and stay details"
                  className="inline-flex items-center gap-1.5 rounded-full border border-orange-400/40 bg-gradient-to-r from-orange-500 to-amber-500/10 px-4 py-2 text-[10px] font-black uppercase tracking-[0.2em] text-amber-300 transition-colors hover:border-orange-400 hover:bg-gradient-to-r from-orange-500 to-amber-500/20"
                >
                  <BedDouble size={13} />
                  Download Accommodation
                </button>
                <button
                  type="button"
                  onClick={exportMerch}
                  title="Download all merchandise orders with size, quantity, delivery status, and shipping address"
                  className="inline-flex items-center gap-1.5 rounded-full border border-orange-400/40 bg-gradient-to-r from-orange-500 to-amber-500/10 px-4 py-2 text-[10px] font-black uppercase tracking-[0.2em] text-amber-300 transition-colors hover:border-orange-400 hover:bg-gradient-to-r from-orange-500 to-amber-500/20"
                >
                  <ShoppingBag size={13} />
                  Download Merch
                </button>
                <button
                  type="button"
                  disabled={exportingTeams}
                  onClick={exportTeams}
                  title="Download all registered teams with event, leader contact info, and every team member DHN-ID"
                  className="inline-flex items-center gap-1.5 rounded-full border border-orange-400/40 bg-gradient-to-r from-orange-500 to-amber-500/10 px-4 py-2 text-[10px] font-black uppercase tracking-[0.2em] text-amber-300 transition-colors hover:border-orange-400 hover:bg-gradient-to-r from-orange-500 to-amber-500/20 disabled:opacity-50"
                >
                  <Users size={13} />
                  {exportingTeams ? 'Exporting Teams…' : 'Download Teams'}
                </button>
              </div>

              <div className="mb-6 flex flex-wrap items-center gap-2">
                {FILTERS.map(({ key, label, icon: Icon }) => {
                  const active = activeFilters.includes(key);
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => toggleFilter(key)}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-[11px] font-bold uppercase tracking-[0.15em] transition-all ${
                        active
                          ? 'border-orange-400 bg-gradient-to-r from-orange-500 to-amber-500 text-black font-black shadow-[0_0_18px_rgba(255,87,34,0.55)] ring-2 ring-orange-500/70'
                          : 'border-white/30 bg-white/[0.08] text-white/90 hover:border-orange-400/70 hover:bg-white/[0.12] hover:text-white'
                      }`}
                    >
                      <Icon size={12} />
                      {label} ({filterCounts[key] ?? 0})
                    </button>
                  );
                })}
                {activeFilters.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setActiveFilters([])}
                    className="text-[10px] uppercase tracking-[0.2em] text-white/30 hover:text-white/60"
                  >
                    Clear filters
                  </button>
                )}
              </div>

              {loading && <p className="text-sm text-white/40">Loading registrants…</p>}
              {error && (
                <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
                  {error}
                </p>
              )}

              {!loading && !error && !groupMode && (
                <div className="space-y-2">
                  {filtered.map((u) => (
                    <UserRow
                      key={u.user_id}
                      user={u}
                      session={session}
                      expanded={expanded === u.user_id}
                      onToggle={() => setExpanded(expanded === u.user_id ? null : u.user_id)}
                      onSaved={loadUsers}
                      pushToast={pushToast}
                    />
                  ))}
                  {filtered.length === 0 && (
                    <p className="text-sm text-white/40">No registrants match your search/filters.</p>
                  )}
                </div>
              )}

              {!loading && !error && groupMode && grouped && (
                <div className="space-y-8">
                  {grouped.map((group) => (
                    <div key={group.section}>
                      <h2
                        className="mb-3 font-mono text-xs uppercase tracking-widest"
                        style={{ color: group.color }}
                      >
                        {group.section}
                      </h2>
                      <div className="space-y-2">
                        {group.cards.map((row, i) => (
                          <UserRow
                            key={`${row.user.user_id}-${i}`}
                            user={row.user}
                            session={session}
                            expanded={expanded === `${row.user.user_id}-${i}`}
                            onToggle={() =>
                              setExpanded(
                                expanded === `${row.user.user_id}-${i}` ? null : `${row.user.user_id}-${i}`
                              )
                            }
                            onSaved={loadUsers}
                            pushToast={pushToast}
                            subtitle={row.itemTitle}
                          />
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function StatCard({ icon: Icon, label, value, sub }) {
  return (
    <div className="glass-card flex items-center gap-3 rounded-xl border border-white/10 p-3">
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-orange-500/30 bg-orange-500/10 text-amber-300">
        <Icon size={16} />
      </div>
      <div className="min-w-0">
        <p className="text-[10px] uppercase tracking-[0.2em] text-white/40">{label}</p>
        <p className="text-lg font-black leading-tight text-white">{value}</p>
        {sub && <p className="truncate text-[10px] text-white/30">{sub}</p>}
      </div>
    </div>
  );
}

function LogRow({ log }) {
  const isAuth = log.action === 'login' || log.action === 'logout';
  const Icon = log.action === 'login' ? LogIn : log.action === 'logout' ? LogOut : ScrollText;
  return (
    <div
      className={`glass-card rounded-xl p-4 text-xs ${
        isAuth ? 'border-white/10' : 'border-orange-500/20'
      }`}
    >
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 font-semibold text-amber-300">
          <Icon size={12} className={isAuth ? 'text-white/40' : 'text-orange-400'} />
          {log.admin_name || log.admin_callsign || 'Unknown admin'}
        </span>
        <span className="text-white/30">
          {log.created_at ? new Date(log.created_at).toLocaleString() : '—'}
        </span>
      </div>
      <p className="text-white/60">
        {log.action || 'update'}
        {log.target_email || log.target_user_id ? (
          <>
            {' '}on <span className="text-white/80">{log.target_email || log.target_user_id}</span>
          </>
        ) : null}
      </p>
      {log.changes && (
        <pre className="mt-2 overflow-x-auto rounded-lg bg-black/40 p-2 text-[10px] text-white/40">
          {JSON.stringify(log.changes, null, 2)}
        </pre>
      )}
    </div>
  );
}

const TEAM_BADGE_PALETTE = [
  'border-cyan-400/45 bg-cyan-500/15 text-cyan-200',
  'border-fuchsia-400/45 bg-fuchsia-500/15 text-fuchsia-200',
  'border-emerald-400/45 bg-emerald-500/15 text-emerald-200',
  'border-amber-400/45 bg-amber-500/15 text-amber-200',
  'border-sky-400/45 bg-sky-500/15 text-sky-200',
  'border-rose-400/45 bg-rose-500/15 text-rose-200',
];

function buildProfileModalDataFromUser(u, teamsByCode = new Map()) {
  const buckets = paidBuckets(u);
  const ids = paidIds(u).map(String);
  const itemsPaid = Array.isArray(u.registration?.details?.items_paid)
    ? u.registration.details.items_paid
    : [];
  const paidMerch = itemsPaid
    .filter((it) => String(it?.internal_id || '').startsWith('merch-'))
    .map((it) => {
      const qty = Number(it.qty) || 1;
      return qty > 1 ? `${cleanItemTitle(it)} x${qty}` : cleanItemTitle(it);
    });
  if (paidMerch.length === 0) {
    for (const id of ids) {
      if (id.startsWith('merch-')) paidMerch.push(findCatalogItem(id)?.title || id);
    }
  }
  const hasDelivery = ids.includes('delivery');
  const merchSummary = [
    u.merch_selection || null,
    ...paidMerch,
    hasDelivery ? 'Home Delivery' : null,
  ]
    .filter(Boolean)
    .filter((v, idx, arr) => arr.indexOf(v) === idx)
    .join(' · ');

  const normCode = String(u.unique_code || '').trim().toUpperCase();
  const userTeams = normCode ? teamsByCode.get(normCode) || [] : [];

  return {
    name: u.name || null,
    unique_code: u.unique_code || null,
    email: u.email || null,
    phone: u.phone || null,
    college: u.college || null,
    college_id: u.college_id || null,
    aadhaar_number: u.aadhaar_number || null,
    city: u.city || null,
    gender: u.gender || null,
    accommodation_room: u.accommodation_room || null,
    merch_selection: merchSummary || null,
    checked_in_at: u.checked_in_at || null,
    payment_status: u.registration?.payment_status || null,
    amount_paid: u.registration?.amount ?? null,
    workshops: buckets.workshops,
    events: buckets.events,
    food: buckets.food,
    teams: userTeams,
  };
}

function CheckInPanel({ session, pushToast, users, onCheckedIn }) {
  const [scanning, setScanning] = useState(false);
  const [result, setResult] = useState(null); // { loading } | { error } | { data, already, viewOnly }
  const [manualCode, setManualCode] = useState('');
  const [checkedInSearch, setCheckedInSearch] = useState('');
  // 'latest' = most recent check-ins on top (default), 'oldest' = reverse.
  const [checkInSort, setCheckInSort] = useState('latest');
  const [rawTeams, setRawTeams] = useState([]);
  const [teamNameByCode, setTeamNameByCode] = useState({});

  useEffect(() => {
    let active = true;
    fetch('/api/admin/team', { headers: adminHeaders(session), cache: 'no-store' })
      .then((res) => res.json())
      .then((json) => {
        if (!active || !json?.success) return;
        setRawTeams(Array.isArray(json.data) ? json.data : []);
        setTeamNameByCode(json.nameByCode || {});
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [session]);

  const { teamsByCode, checkedInTeamGroups } = useMemo(() => {
    const userByCode = new Map(
      (users || [])
        .filter((u) => u.unique_code)
        .map((u) => [String(u.unique_code).trim().toUpperCase(), u])
    );

    const perEventCount = new Map();
    const byCode = new Map();
    const groupsWithCheckedIn = [];

    rawTeams.forEach((team, idx) => {
      const eventId = String(team.event_id || '');
      const eventTitle = findCatalogItem(eventId)?.title || eventId;
      const teamNo = (perEventCount.get(eventId) || 0) + 1;
      perEventCount.set(eventId, teamNo);

      const leaderCode = String(team.leader_unique_code || '').trim().toUpperCase();
      const memberCodes = [
        ...new Set(
          [leaderCode, ...(Array.isArray(team.member_codes) ? team.member_codes : [])]
            .map((c) => String(c || '').trim().toUpperCase())
            .filter(Boolean)
        ),
      ];

      const members = memberCodes.map((c) => {
        const u = userByCode.get(c);
        return {
          unique_code: c,
          name: u?.name || teamNameByCode[c] || null,
          checked_in_at: u?.checked_in_at || null,
          is_leader: c === leaderCode,
        };
      });

      const checkedInCount = members.filter((m) => Boolean(m.checked_in_at)).length;
      const colorClass = TEAM_BADGE_PALETTE[idx % TEAM_BADGE_PALETTE.length];

      const enriched = {
        id: team.id,
        team_label: `Team #${teamNo}`,
        event_id: eventId,
        event_title: eventTitle,
        leader_unique_code: leaderCode,
        confirmed: Boolean(team.confirmed),
        colorClass,
        checkedInCount,
        totalCount: members.length,
        members,
      };

      for (const c of memberCodes) {
        const list = byCode.get(c) || [];
        list.push({ ...enriched, is_leader: c === leaderCode });
        byCode.set(c, list);
      }

      if (checkedInCount > 0) {
        groupsWithCheckedIn.push(enriched);
      }
    });

    return { teamsByCode: byCode, checkedInTeamGroups: groupsWithCheckedIn };
  }, [rawTeams, teamNameByCode, users]);

  const handleScan = async (code) => {
    setScanning(false);
    setResult({ loading: true });
    try {
      const res = await fetch('/api/admin/checkin', {
        method: 'POST',
        headers: adminHeaders(session, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ code }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        setResult({ error: json.message || 'No attendee found for that code.' });
        return;
      }
      setResult({ data: json.data, already: !!json.already_checked_in });
      pushToast?.(
        json.already_checked_in
          ? `${json.data.name || json.data.unique_code} was already checked in.`
          : `Checked in ${json.data.name || json.data.unique_code}.`
      );
      if (!json.already_checked_in) onCheckedIn?.(json.data);
    } catch (err) {
      setResult({ error: err.message || 'Something went wrong.' });
    }
  };

  const checkedIn = (users || [])
    .filter((u) => u.checked_in_at)
    .sort((a, b) =>
      checkInSort === 'oldest'
        ? new Date(a.checked_in_at) - new Date(b.checked_in_at)
        : new Date(b.checked_in_at) - new Date(a.checked_in_at)
    );

  const visibleCheckedIn = checkedInSearch.trim()
    ? checkedIn.filter((u) => {
        const q = checkedInSearch.trim().toLowerCase();
        const code = String(u.unique_code || '').trim().toUpperCase();
        const teamText = (teamsByCode.get(code) || [])
          .map((t) => `${t.event_title} ${t.team_label}`)
          .join(' ')
          .toLowerCase();
        return (
          (u.name || '').toLowerCase().includes(q) ||
          (u.unique_code || '').toLowerCase().includes(q) ||
          (u.phone || '').toLowerCase().includes(q) ||
          teamText.includes(q)
        );
      })
    : checkedIn;

  return (
    <div>
      <p className="mb-4 text-[10px] uppercase tracking-[0.2em] text-orange-400/80">
        Scan an attendee&apos;s QR to stamp their check-in time — rescanning an already checked-in
        attendee won&apos;t overwrite it.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => {
            setResult(null);
            setScanning(true);
          }}
          className="inline-flex items-center gap-2 rounded-full bg-gradient-to-r from-orange-500 to-amber-500 px-6 py-3 text-[10px] font-black uppercase tracking-[0.2em] text-black hover:bg-white transition-colors"
        >
          <QrCode size={14} /> Scan QR
        </button>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            const code = manualCode.trim();
            if (!code) return;
            setManualCode('');
            handleScan(code);
          }}
          className="flex items-center gap-2"
        >
          <input
            type="text"
            value={manualCode}
            onChange={(e) => setManualCode(e.target.value.toUpperCase())}
            placeholder="Enter DHN-ID manually"
            className="w-48 rounded-full border border-white/15 bg-black/40 px-4 py-2.5 text-xs font-mono outline-none transition-colors focus:border-orange-500/60"
          />
          <button
            type="submit"
            disabled={!manualCode.trim()}
            className="inline-flex items-center gap-1.5 rounded-full border border-orange-500/40 bg-orange-500/10 px-5 py-2.5 text-[10px] font-black uppercase tracking-[0.2em] text-amber-300 transition-colors hover:border-orange-500/70 hover:bg-orange-500/20 disabled:opacity-40"
          >
            Check In
          </button>
        </form>
      </div>

      {scanning && <QrScanner onScan={handleScan} onClose={() => setScanning(false)} title="Scan Attendee QR" />}
      {result && (
        <CheckInResultModal
          result={result}
          onRescan={() => {
            setResult(null);
            setScanning(true);
          }}
          onClose={() => setResult(null)}
        />
      )}

      {checkedInTeamGroups.length > 0 && (
        <div className="mt-7 rounded-2xl border border-white/10 bg-white/[0.02] p-4 space-y-3">
          <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.2em] text-cyan-300">
            <Users size={12} /> Checked-In Teams ({checkedInTeamGroups.length})
          </p>
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
            {checkedInTeamGroups.map((grp) => (
              <div
                key={grp.id}
                className="rounded-xl border border-white/10 bg-black/35 p-3 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${grp.colorClass}`}
                  >
                    <Users size={11} />
                    {grp.event_title} · {grp.team_label}
                  </span>
                  <span className="font-mono text-[10px] font-bold text-emerald-300">
                    {grp.checkedInCount}/{grp.totalCount} Checked In
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {grp.members.map((m) => (
                    <span
                      key={m.unique_code}
                      className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] ${
                        m.checked_in_at
                          ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-200'
                          : 'border-white/10 bg-white/[0.03] text-white/45'
                      }`}
                    >
                      <span>{m.checked_in_at ? '✓' : '○'}</span>
                      <span className="font-semibold">{m.name || m.unique_code}</span>
                      <span className="font-mono text-[10px] opacity-75">({m.unique_code})</span>
                      {m.is_leader && (
                        <span className="text-[9px] font-bold uppercase text-amber-300">Leader</span>
                      )}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="mt-8">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <p className="flex items-center gap-1.5 text-[10px] uppercase tracking-[0.2em] text-orange-400/80">
            <CalendarCheck2 size={12} /> Checked In ({checkedIn.length}) · Click any attendee to view full profile
          </p>
          {checkedIn.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setCheckInSort((s) => (s === 'latest' ? 'oldest' : 'latest'))}
                title="Toggle check-in time order"
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[10px] font-black uppercase tracking-[0.2em] transition-colors ${
                  checkInSort === 'latest'
                    ? 'border-orange-400 bg-gradient-to-r from-orange-500 to-amber-500 text-black shadow-[0_0_18px_rgba(255,87,34,0.55)] ring-2 ring-orange-500/70'
                    : 'border-white/30 bg-white/[0.08] text-white/90 hover:border-orange-400/70 hover:bg-white/[0.12] hover:text-white'
                }`}
              >
                <CalendarClock size={12} />
                {checkInSort === 'latest' ? 'Sort: Recent First' : 'Sort: Oldest First'}
              </button>
              <div className="relative">
                <Search size={12} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-white/35" />
                <input
                  type="text"
                  value={checkedInSearch}
                  onChange={(e) => setCheckedInSearch(e.target.value)}
                  placeholder="Search name, DHN-ID, or team…"
                  className="w-56 rounded-full border border-white/15 bg-black/40 pl-8 pr-3 py-1.5 text-xs text-white placeholder-white/35 outline-none focus:border-orange-500/50"
                />
              </div>
            </div>
          )}
        </div>
        {checkedIn.length === 0 ? (
          <p className="rounded-lg border border-dashed border-white/10 bg-white/[0.02] px-4 py-6 text-center text-xs text-white/30">
            No one has checked in yet.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-white/10">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/10 bg-white/[0.03] text-[10px] uppercase tracking-[0.15em] text-white/40">
                  <th className="px-4 py-2.5 font-semibold">Name</th>
                  <th className="px-4 py-2.5 font-semibold">DHN-ID</th>
                  <th className="px-4 py-2.5 font-semibold">Team</th>
                  <th className="px-4 py-2.5 font-semibold">Passes</th>
                  <th className="px-4 py-2.5 font-semibold">Check-in Time</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Profile</th>
                </tr>
              </thead>
              <tbody>
                {visibleCheckedIn.map((u) => {
                  const buckets = paidBuckets(u);
                  const code = String(u.unique_code || '').trim().toUpperCase();
                  const userTeams = code ? teamsByCode.get(code) || [] : [];
                  return (
                    <tr
                      key={u.user_id}
                      onClick={() =>
                        setResult({
                          data: buildProfileModalDataFromUser(u, teamsByCode),
                          already: true,
                          viewOnly: true,
                        })
                      }
                      className="cursor-pointer border-b border-white/5 last:border-b-0 transition-colors hover:bg-orange-500/[0.07]"
                    >
                      <td className="px-4 py-3">
                        <p className="font-semibold text-white/90">{u.name || 'Unnamed'}</p>
                        {u.phone && <p className="text-[11px] text-white/45 font-mono">{u.phone}</p>}
                      </td>
                      <td className="px-4 py-3 font-mono text-amber-300">{u.unique_code || '—'}</td>
                      <td className="px-4 py-3">
                        {userTeams.length > 0 ? (
                          <div className="flex flex-wrap gap-1">
                            {userTeams.map((t) => (
                              <span
                                key={t.id}
                                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${t.colorClass}`}
                              >
                                <Users size={10} />
                                {t.event_title} · {t.team_label} ({t.checkedInCount}/{t.totalCount} in)
                              </span>
                            ))}
                          </div>
                        ) : (
                          <span className="text-[11px] text-white/30">Solo</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1">
                          {buckets.workshops.length > 0 && (
                            <span className="rounded-full border border-orange-500/35 bg-orange-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-200">
                              {buckets.workshops.length} Workshop{buckets.workshops.length > 1 ? 's' : ''}
                            </span>
                          )}
                          {buckets.events.length > 0 && (
                            <span className="rounded-full border border-purple-500/35 bg-purple-500/15 px-2 py-0.5 text-[10px] font-semibold text-purple-200">
                              {buckets.events.length} Event{buckets.events.length > 1 ? 's' : ''}
                            </span>
                          )}
                          {buckets.workshops.length === 0 && buckets.events.length === 0 && (
                            <span className="text-[11px] text-white/35">—</span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-white/60">{new Date(u.checked_in_at).toLocaleString()}</td>
                      <td className="px-4 py-3 text-right">
                        <span className="inline-flex items-center rounded-full border border-orange-500/40 bg-orange-500/10 px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-amber-300">
                          View
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

function CheckInDetailTile({ label, value, highlight = false, mono = false }) {
  return (
    <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] px-3 py-2">
      <p className="text-[9px] font-bold uppercase tracking-[0.16em] text-white/40">{label}</p>
      <p
        className={`mt-0.5 truncate text-xs font-semibold ${
          highlight ? 'text-amber-300' : 'text-white/90'
        } ${mono ? 'font-mono' : ''}`}
        title={value || undefined}
      >
        {value || '—'}
      </p>
    </div>
  );
}

function CheckInResultModal({ result, onRescan, onClose }) {
  useBodyScrollLock(true);
  const d = result.data;
  const workshops = Array.isArray(d?.workshops) ? d.workshops : [];
  const events = Array.isArray(d?.events) ? d.events : [];
  const food = Array.isArray(d?.food) ? d.food : [];

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[100] flex items-start justify-center overflow-y-auto bg-black/80 backdrop-blur-sm p-4 pt-12 sm:p-6 sm:pt-16"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl max-h-[88vh] overflow-y-auto rounded-2xl border border-white/15 bg-[#090C12] shadow-[0_24px_80px_rgba(0,0,0,0.85)]"
      >
        {result.loading && (
          <div className="p-8 text-center space-y-2">
            <div className="mx-auto h-6 w-6 animate-spin rounded-full border-2 border-orange-500/30 border-t-orange-400" />
            <p className="text-sm font-medium text-white/70">Checking in attendee…</p>
          </div>
        )}

        {result.error && (
          <div className="p-6 text-center space-y-4">
            <p className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
              {result.error}
            </p>
          </div>
        )}

        {d && (
          <div className="divide-y divide-white/10">
            {/* Header */}
            <div className="p-5 sm:p-6 bg-gradient-to-r from-orange-500/[0.08] via-transparent to-transparent">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xl font-black tracking-tight text-white truncate">
                    {d.name || 'Unnamed Attendee'}
                  </p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2">
                    <span className="rounded-md border border-amber-400/35 bg-amber-500/15 px-2 py-0.5 font-mono text-xs font-bold text-amber-300">
                      {d.unique_code || '—'}
                    </span>
                    {d.checked_in_at && (
                      <span className="text-[11px] text-white/50">
                        Checked in: {new Date(d.checked_in_at).toLocaleString()}
                      </span>
                    )}
                  </div>
                </div>
                <span
                  className={`shrink-0 rounded-full border px-3 py-1 text-[10px] font-black uppercase tracking-[0.16em] ${
                    result.already
                      ? 'border-amber-400/40 bg-amber-500/15 text-amber-200'
                      : 'border-emerald-400/45 bg-emerald-500/20 text-emerald-200'
                  }`}
                >
                  {result.viewOnly
                    ? 'Checked In'
                    : result.already
                      ? 'Already Checked In'
                      : '✓ Checked In Now'}
                </span>
              </div>
            </div>

            {/* Attendee Info Grid */}
            <div className="p-5 sm:p-6">
              <p className="mb-3 text-[10px] font-bold uppercase tracking-[0.2em] text-orange-400/85">
                Attendee Details
              </p>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                <CheckInDetailTile label="Phone" value={d.phone} mono />
                <CheckInDetailTile label="College" value={d.college} />
                <CheckInDetailTile label="College ID" value={d.college_id} mono />
                <CheckInDetailTile label="Aadhaar" value={d.aadhaar_number} mono />
                <CheckInDetailTile label="City" value={d.city} />
                <CheckInDetailTile label="Gender" value={d.gender} />
                <CheckInDetailTile label="Accommodation Room" value={d.accommodation_room} highlight={Boolean(d.accommodation_room)} />
                <CheckInDetailTile
                  label="Payment Status"
                  value={
                    d.payment_status
                      ? `${String(d.payment_status).toUpperCase()}${d.amount_paid ? ` · ₹${d.amount_paid}` : ''}`
                      : '—'
                  }
                  highlight={d.payment_status === 'paid' || d.payment_status === 'team'}
                />
                {d.email && <CheckInDetailTile label="Email" value={d.email} />}
              </div>
            </div>

            {/* Registered Passes & Purchases */}
            <div className="p-5 sm:p-6 space-y-4">
              <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-orange-400/85">
                Registered Passes &amp; Purchases
              </p>

              {/* Workshops */}
              <div>
                <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-white/45">
                  Workshops ({workshops.length})
                </p>
                {workshops.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {workshops.map((w, idx) => (
                      <span
                        key={`${w}-${idx}`}
                        className="rounded-lg border border-orange-500/35 bg-orange-500/12 px-2.5 py-1 text-xs font-medium text-amber-100"
                      >
                        {w}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-white/35">None</p>
                )}
              </div>

              {/* Events */}
              <div>
                <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-white/45">
                  Events ({events.length})
                </p>
                {events.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {events.map((ev, idx) => (
                      <span
                        key={`${ev}-${idx}`}
                        className="rounded-lg border border-purple-500/35 bg-purple-500/15 px-2.5 py-1 text-xs font-medium text-purple-100"
                      >
                        {ev}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-white/35">None</p>
                )}
              </div>

              {/* Merch & Food */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-white/45">
                    Merch &amp; Delivery
                  </p>
                  {d.merch_selection ? (
                    <span className="inline-block rounded-lg border border-emerald-500/35 bg-emerald-500/15 px-2.5 py-1 text-xs font-medium text-emerald-200">
                      {d.merch_selection}
                    </span>
                  ) : (
                    <p className="text-xs text-white/35">None</p>
                  )}
                </div>
                {food.length > 0 && (
                  <div>
                    <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-white/45">
                      Food ({food.length})
                    </p>
                    <div className="flex flex-wrap gap-1">
                      {food.map((f, idx) => (
                        <span
                          key={`${f}-${idx}`}
                          className="rounded-lg border border-sky-500/35 bg-sky-500/15 px-2 py-0.5 text-xs font-medium text-sky-200"
                        >
                          {f}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Team Rosters & Live Teammate Check-In Status */}
              {Array.isArray(d.teams) && d.teams.length > 0 && (
                <div className="pt-2 border-t border-white/10 space-y-2.5">
                  <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-cyan-300">
                    Team Roster ({d.teams.length})
                  </p>
                  {d.teams.map((t) => {
                    const members = Array.isArray(t.members) ? t.members : [];
                    const checkedCount = members.filter((m) => Boolean(m.checked_in_at)).length;
                    return (
                      <div
                        key={t.id || t.event_id}
                        className="rounded-xl border border-cyan-500/25 bg-cyan-500/[0.06] p-3 space-y-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-bold text-white">
                            {t.event_title || t.event_id}
                            {t.team_label ? ` · ${t.team_label}` : ''}
                            <span className="ml-2 text-[10px] font-mono uppercase text-amber-300">
                              {t.is_leader ? 'Leader' : 'Member'}
                            </span>
                          </span>
                          <span className="font-mono text-[10px] font-bold text-emerald-300">
                            {checkedCount}/{members.length} Checked In
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {members.map((m) => (
                            <span
                              key={m.unique_code}
                              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] ${
                                m.checked_in_at
                                  ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-200'
                                  : 'border-white/10 bg-black/40 text-white/50'
                              }`}
                            >
                              <span>{m.checked_in_at ? '✓' : '○'}</span>
                              <span className="font-semibold">{m.name || m.unique_code}</span>
                              <span className="font-mono text-[10px] opacity-75">({m.unique_code})</span>
                              {m.is_leader && (
                                <span className="text-[9px] font-bold uppercase text-amber-300">Leader</span>
                              )}
                            </span>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        <div className="flex gap-2.5 border-t border-white/10 bg-black/30 p-4 sm:px-6">
          <button
            onClick={onRescan}
            className="flex-1 rounded-full bg-gradient-to-r from-orange-500 to-amber-500 px-4 py-2.5 text-[10px] font-black uppercase tracking-[0.2em] text-black hover:brightness-110 transition"
          >
            {result.viewOnly ? 'Scan QR' : 'Scan Next'}
          </button>
          <button
            onClick={onClose}
            className="flex-1 rounded-full border border-white/15 bg-white/[0.03] px-4 py-2.5 text-[10px] font-black uppercase tracking-[0.2em] text-white/75 hover:bg-white/10 hover:text-white transition"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

function UserRow({ user, session, expanded, onToggle, onSaved, pushToast, subtitle }) {
  const [form, setForm] = useState({
    accommodation_room: user.accommodation_room || '',
  });
  const [guestForm, setGuestForm] = useState({
    name: user.name || '',
    phone: user.phone || '',
    college: user.college || '',
    city: user.city || '',
    gender: user.gender || '',
  });
  const status = accommodationStatus(user);
  const buckets = paidBuckets(user);
  const eventEntries = [...new Set([...paidIds(user).map(String), ...registeredEventIds(user)])]
    .filter(
      (id) =>
        WORKSHOP_IDS.has(id) ||
        EVENT_IDS.has(id) ||
        user.registration?.payment_status === 'team'
    )
    .map((id) => {
      const item = findCatalogItem(id);
      return { id, title: item?.title || id, groupSize: Number(item?.groupSize) || 1 };
    });
  const bookedOrPending = status.tone !== 'none';
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState('');
  const [showCart, setShowCart] = useState(false);

  const handleSave = async () => {
    setSaving(true);
    setSaveMsg('');
    try {
      const fields = {
        ...form,
        accommodation_room: form.accommodation_room || null,
      };
      const res = await fetch('/api/admin/profile', {
        method: 'PATCH',
        headers: adminHeaders(session, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ user_id: user.user_id, fields }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSaveMsg(data.message || 'Save failed.');
        pushToast?.(`Failed to save "${user.name || user.unique_code || user.user_id}": ${data.message || 'unknown error'}`, 'error');
        return;
      }
      setSaveMsg('Saved.');
      pushToast?.(`Saved changes to "${user.name || user.unique_code || user.user_id}".`);
      onSaved?.();
    } finally {
      setSaving(false);
    }
  };

  const handleGuestSave = async () => {
    setSaving(true);
    setSaveMsg('');
    try {
      const res = await fetch('/api/admin/guest-profile', {
        method: 'PATCH',
        headers: adminHeaders(session, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ email: user.email, fields: guestForm }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSaveMsg(data.message || 'Save failed.');
        pushToast?.(`Failed to save "${user.name || user.email}": ${data.message || 'unknown error'}`, 'error');
        return;
      }
      setSaveMsg('Saved.');
      pushToast?.(`Saved changes to "${guestForm.name || user.email}".`);
      onSaved?.();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="glass-card overflow-hidden rounded-xl border border-white/10 transition-colors hover:border-orange-500/20">
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left"
      >
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{user.name || 'Unnamed'}</p>
          <p className="truncate text-xs text-white/40">
            {user.unique_code || '—'} · {user.phone || user.email || '—'}
            {subtitle ? ` · ${subtitle}` : ''}
          </p>
          <p className="mt-1 truncate text-[11px] text-white/50">
            {user.college || user.registration?.details?.college || 'College —'} ·{' '}
            {user.gender || user.registration?.details?.gender || 'Gender —'} · Aadhaar{' '}
            {user.aadhaar_number || user.registration?.details?.aadhaar_number || '—'}
          </p>
        </div>
        {hasAccommodation(user) && (
          <BedDouble size={13} className="shrink-0 text-orange-400/70" />
        )}
        <ChevronDown
          size={16}
          className={`shrink-0 text-white/40 transition-transform ${expanded ? 'rotate-180' : ''}`}
        />
      </button>

      {expanded && (
        <div className="border-t border-white/10">
          <div className="px-4 py-4">
              <div className="mb-5 grid grid-cols-1 gap-2.5 rounded-lg border border-white/5 bg-white/[0.02] p-3 text-xs text-white/60 sm:grid-cols-2">
                <p className="sm:col-span-2">Email: {user.email || '—'}</p>
                <p>College: {user.college || user.registration?.details?.college || '—'}</p>
                <p>City: {user.city || user.registration?.details?.city || '—'}</p>
                <p>Gender: {user.gender || user.registration?.details?.gender || '—'}</p>
                <p>
                  Aadhaar: {user.aadhaar_number || user.registration?.details?.aadhaar_number || '—'}
                </p>
                <p>Payment status: {user.registration?.payment_status || '—'}</p>
                <p>
                  Accommodation:{' '}
                  <span
                    className={
                      status.tone === 'booked'
                        ? 'text-amber-300'
                        : status.tone === 'pending'
                        ? 'text-amber-300'
                        : 'text-white/40'
                    }
                  >
                    {status.label}
                    {status.tone === 'booked' && accommodationDates(user) ? ` (${accommodationDates(user)})` : ''}
                  </span>
                </p>
                <p className="sm:col-span-2">
                  Workshops: {buckets.workshops.join(', ') || '—'}
                </p>
                <p className="sm:col-span-2">
                  Events: {buckets.events.join(', ') || '—'}
                </p>
                <p className="sm:col-span-2">
                  Day Passes: {buckets.dayPasses.join(', ') || '—'}
                </p>
                <p className="sm:col-span-2">
                  Food: {buckets.food.join(', ') || '—'}
                </p>
                {buckets.other.length > 0 && (
                  <p className="sm:col-span-2 text-amber-300">
                    Other paid (no catalog match): {buckets.other.join(', ')}
                  </p>
                )}
                <p className="sm:col-span-2">
                  Merch selection: {user.merch_selection || '—'} <span className="text-white/30">(read-only, set by user)</span>
                </p>
                <p>Total paid: ₹{user.registration?.amount ?? 0}</p>
              </div>

              {Array.isArray(user.registration?.details?.items_paid) &&
                user.registration.details.items_paid.length > 0 && (
                  <div className="mb-5 rounded-lg border border-white/5 bg-white/[0.02] p-3 text-xs text-white/60">
                    <p className="mb-2 text-[10px] uppercase tracking-[0.2em] text-orange-400/80">
                      Paid Items (detailed)
                    </p>
                    <div className="space-y-1">
                      {user.registration.details.items_paid.map((item, i) => (
                        <p key={item.booking_uid || item.booking_id || i}>
                          {cleanItemTitle(item)} × {item.qty} — ₹{item.amount}
                          {item.dates?.length ? ` · ${item.dates.map(shortDay).join(', ')}` : ''}
                          {item.needs_day_selection ? (
                            <span className="ml-1 text-amber-300">(days unconfirmed)</span>
                          ) : null}
                        </p>
                      ))}
                    </div>
                  </div>
                )}

              {eventEntries.length > 0 && (
                <div className="mb-5">
                  <p className="mb-2 flex items-center gap-1.5 text-[10px] uppercase tracking-[0.2em] text-orange-400/80">
                    <Users size={12} /> Events / Teams
                  </p>
                  <div className="space-y-2">
                    {eventEntries.map((e) => (
                      <ParticipantsPanel
                        key={e.id}
                        eventId={e.id}
                        title={e.title}
                        groupSize={e.groupSize}
                        ownerCode={user.unique_code}
                        session={session}
                        pushToast={pushToast}
                        onSaved={onSaved}
                      />
                    ))}
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={() => setShowCart((v) => !v)}
                className="mb-4 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.2em] text-white/40 hover:text-amber-300"
              >
                <ChevronDown
                  size={12}
                  className={`transition-transform ${showCart ? 'rotate-180' : ''}`}
                />
                In Cart {(user.cart_items || []).length > 0 ? `(${user.cart_items.length})` : ''}
                <span className="font-normal normal-case tracking-normal text-white/25">
                  — unpaid, not counted in totals
                </span>
              </button>
              {showCart && (
                <div>
                  <p className="mb-5 rounded-lg border border-amber-500/15 bg-amber-500/[0.04] p-3 text-xs text-amber-200/70">
                    {inCartSummary(user.cart_items)}
                  </p>
                </div>
              )}

              {user.is_guest && (
                <div className="mb-5">
                  <p className="mb-2 flex items-center gap-1.5 text-[10px] uppercase tracking-[0.2em] text-orange-400/80">
                    <Users size={12} /> Guest Details (no site account — fill in from another source if known)
                  </p>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <input
                      type="text"
                      value={guestForm.name}
                      onChange={(e) => setGuestForm({ ...guestForm, name: e.target.value })}
                      placeholder="Name"
                      className="w-full rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-xs outline-none transition-colors focus:border-orange-500/30/60"
                    />
                    <input
                      type="text"
                      value={guestForm.phone}
                      onChange={(e) => setGuestForm({ ...guestForm, phone: e.target.value })}
                      placeholder="Phone"
                      className="w-full rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-xs outline-none transition-colors focus:border-orange-500/30/60"
                    />
                    <input
                      type="text"
                      value={guestForm.college}
                      onChange={(e) => setGuestForm({ ...guestForm, college: e.target.value })}
                      placeholder="College"
                      className="w-full rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-xs outline-none transition-colors focus:border-orange-500/30/60"
                    />
                    <input
                      type="text"
                      value={guestForm.city}
                      onChange={(e) => setGuestForm({ ...guestForm, city: e.target.value })}
                      placeholder="City"
                      className="w-full rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-xs outline-none transition-colors focus:border-orange-500/30/60"
                    />
                    <select
                      value={guestForm.gender}
                      onChange={(e) => setGuestForm({ ...guestForm, gender: e.target.value })}
                      className="w-full rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-xs outline-none transition-colors focus:border-orange-500/30/60"
                    >
                      <option value="">Gender</option>
                      <option value="male">Male</option>
                      <option value="female">Female</option>
                      <option value="other">Other</option>
                    </select>
                  </div>
                </div>
              )}

              <p className="mb-2 flex items-center gap-1.5 text-[10px] uppercase tracking-[0.2em] text-orange-400/80">
                <BedDouble size={12} /> Accommodation
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className="mb-1 flex items-center gap-1 text-[10px] uppercase tracking-[0.2em] text-white/40">
                    <DoorOpen size={11} /> Room / Building
                  </label>
                  {user.is_guest ? (
                    <p className="rounded-lg border border-dashed border-white/10 bg-white/[0.02] px-3 py-2 text-xs text-white/30">
                      No profile row for guest checkouts — room assignment isn&apos;t editable here yet.
                    </p>
                  ) : bookedOrPending ? (
                    <input
                      type="text"
                      value={form.accommodation_room}
                      onChange={(e) => setForm({ ...form, accommodation_room: e.target.value })}
                      placeholder="Block A · Room 204"
                      className="w-full rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-xs outline-none transition-colors focus:border-orange-500/30/60"
                    />
                  ) : (
                    <p className="rounded-lg border border-dashed border-white/10 bg-white/[0.02] px-3 py-2 text-xs text-white/30">
                      User hasn&apos;t booked accommodation yet
                    </p>
                  )}
                </div>

                <div className="sm:col-span-2">
                  <label className="mb-1 flex items-center gap-1 text-[10px] uppercase tracking-[0.2em] text-white/40">
                    <CalendarClock size={11} /> Check-in Time
                  </label>
                  <p className="rounded-lg border border-white/10 bg-white/[0.02] px-3 py-2 text-xs text-white/70">
                    {user.checked_in_at ? (
                      new Date(user.checked_in_at).toLocaleString()
                    ) : (
                      <span className="text-white/30">Not checked in yet — scan their QR in the Check In tab.</span>
                    )}
                  </p>
                </div>
              </div>

              <div className="mt-5 flex items-center gap-3">
                <button
                  type="button"
                  onClick={user.is_guest ? handleGuestSave : handleSave}
                  disabled={saving}
                  className="btn-primary text-[10px] disabled:opacity-60"
                >
                  {saving ? 'Saving…' : 'Save Changes'}
                </button>
                {saveMsg && <span className="text-xs text-white/40">{saveMsg}</span>}
              </div>
            </div>
          </div>
        )}
    </div>
  );
}

// Value for `field.key` off the raw catalog_items row, used to seed the
// edit form. This `item` is the raw DB row from /api/admin/catalog (snake_
// case column names throughout) — NOT the camelCase card shape catalogStore.js
// builds for the public event/workshop pages, so field keys map straight to
// `item[key]` with no translation. (There used to be a FIELD_ALIASES map
// here copied from catalogStore.js's camelCase transform — accent_color ->
// accentColor, duration -> Duration, etc. — which meant every one of those
// fields was silently reading a property that doesn't exist on this raw
// shape and always came back blank/undefined, regardless of what was
// actually saved in the DB. List fields come back as arrays; joined with
// newlines for the textarea.
function catalogFieldValue(item, key) {
  const value = item[key];
  if (Array.isArray(value)) return value.join('\n');
  return value ?? '';
}

function catalogFieldArray(item, key) {
  const value = item[key];
  return Array.isArray(value) ? value : [];
}

// Chip-based list editor — replaces the old "one item per line" textarea.
// Type a value, press Enter/comma to add it as a chip; click × to remove.
function TagListInput({ values, onChange, disabled, placeholder }) {
  const [draft, setDraft] = useState('');

  const commit = () => {
    const v = draft.trim();
    if (v) onChange([...values, v]);
    setDraft('');
  };

  return (
    <div
      className={`flex flex-wrap items-center gap-1.5 rounded-lg border border-white/15 bg-black/40 p-2 ${
        disabled ? 'opacity-90' : ''
      }`}
    >
      {values.map((v, i) => (
        <span
          key={i}
          className="inline-flex items-center gap-1 rounded-full border border-orange-500/30 bg-orange-500/10 px-2.5 py-1 text-[11px] text-amber-200"
        >
          {v}
          {!disabled && (
            <button
              type="button"
              onClick={() => onChange(values.filter((_, idx) => idx !== i))}
              className="text-amber-300/60 hover:text-amber-100"
            >
              ×
            </button>
          )}
        </span>
      ))}
      <input
        type="text"
        value={draft}
        disabled={disabled}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ',') {
            e.preventDefault();
            commit();
          } else if (e.key === 'Backspace' && !draft && values.length) {
            onChange(values.slice(0, -1));
          }
        }}
        onBlur={commit}
        placeholder={placeholder}
        className="min-w-[120px] flex-1 bg-transparent px-1 py-1 text-xs text-white outline-none placeholder:text-white/25"
      />
    </div>
  );
}

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function parseRgba(value) {
  const m = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)/i.exec(value || '');
  if (!m) return { hex: '#ff6b00', alpha: 0.5 };
  const toHex = (n) => Number(n).toString(16).padStart(2, '0');
  return {
    hex: `#${toHex(m[1])}${toHex(m[2])}${toHex(m[3])}`,
    alpha: m[4] !== undefined ? Number(m[4]) : 1,
  };
}

function composeRgba(hex, alpha) {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

function parseGradientStops(value) {
  const stops = [...(value || '').matchAll(/#[0-9a-fA-F]{6}/g)].map((m) => m[0]);
  while (stops.length < 3) stops.push(['#0b1c2f', '#123f5d', '#081019'][stops.length]);
  return stops.slice(0, 3);
}

function composeGradient(stops) {
  return `linear-gradient(135deg,${stops.join(',')})`;
}

// Icon-only toggle for the per-field "Skip" control. Off = the field is
// included in the save. Clicking it just makes it glow amber — that's the
// entire "skipped" state, no label needed.
function SkipToggle({ skipped, onChange }) {
  return (
    <button
      type="button"
      onClick={() => onChange(!skipped)}
      title={skipped ? 'Skipped — click to include' : 'Click to skip this field'}
      className="inline-flex items-center gap-1.5"
    >
      <span
        className="h-4 w-4 shrink-0 rounded-full border transition-all duration-200"
        style={
          skipped
            ? {
                borderColor: 'rgba(245,158,11,0.7)',
                background: 'rgba(245,158,11,0.35)',
                boxShadow: '0 0 10px 2px rgba(245,158,11,0.8)',
              }
            : {
                borderColor: 'rgba(255,255,255,0.2)',
                background: 'rgba(255,255,255,0.03)',
                boxShadow: 'none',
              }
        }
      />
      <span className={`text-[9px] font-black uppercase tracking-[0.15em] ${skipped ? 'text-amber-300' : 'text-white/30'}`}>
        Skip
      </span>
    </button>
  );
}

const EMPTY_CONTACT = { name: '', role: '', phone: '' };

function CatalogItemRow({ item, session, expanded, onToggle, onCollapse, onSaved, pushToast, onMove, canMoveUp, canMoveDown }) {
  const scalarFields = [...CATALOG_TEXT_FIELDS, ...CATALOG_TEXTAREA_FIELDS, ...CATALOG_COLOR_FIELDS];
  const allFields = [...scalarFields, ...CATALOG_LIST_FIELDS];

  const [form, setForm] = useState(() =>
    Object.fromEntries(scalarFields.map((f) => [f.key, catalogFieldValue(item, f.key)]))
  );
  const [listForm, setListForm] = useState(() =>
    Object.fromEntries(CATALOG_LIST_FIELDS.map((f) => [f.key, catalogFieldArray(item, f.key)]))
  );
  // "Skip" flags used to be pure in-memory UI state — they always started
  // back at all-false, so anything you'd marked skipped looked "unlocked"
  // the moment you reopened the item, whether that was a fresh page load,
  // a different admin session, or even just this item scrolling out of the
  // filtered list and back in. Persisted per item+field in localStorage now,
  // so it actually stays set until you deliberately un-skip it.
  const skipStorageKey = `admin_catalog_skip:${item.id}`;
  const [skip, setSkipState] = useState(() => {
    const defaults = Object.fromEntries([...allFields, { key: 'contacts' }].map((f) => [f.key, false]));
    if (typeof window === 'undefined') return defaults;
    try {
      const saved = JSON.parse(window.localStorage.getItem(skipStorageKey) || '{}');
      return { ...defaults, ...saved };
    } catch {
      return defaults;
    }
  });
  const setSkip = (next) => {
    setSkipState(next);
    try {
      window.localStorage.setItem(skipStorageKey, JSON.stringify(next));
    } catch {
      // localStorage unavailable (private mode, quota, etc.) — skip still
      // works for the current session via React state, just won't persist.
    }
  };
  const [contacts, setContacts] = useState(() =>
    Array.isArray(item.contacts) && item.contacts.length ? item.contacts : [EMPTY_CONTACT]
  );
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState('');

  // Snapshot of what was actually loaded from the DB. Saving only ever
  // sends fields whose value has genuinely changed from this — per-item
  // accent/glow/foil colors (and anything else you didn't touch) never get
  // re-submitted, so they can't be clobbered by a save that was only meant
  // to change one other field.
  const initialFormRef = useRef(form);
  const initialListFormRef = useRef(listForm);
  const initialContactsRef = useRef(contacts);

  // This row stays mounted (never remounts) for the whole time the admin
  // panel's Catalog tab is open — collapsing/expanding is just a height
  // animation, not an unmount, and `item` is a brand-new object every time
  // the list re-fetches after any save. Without this, the form's local
  // state was frozen at whatever it saw on the very first render — a fresh
  // page load would show it right, but from then on it would silently
  // drift out of sync with the real DB (edit BGMI, save, and its accent
  // color/eligibility/etc. would keep showing the pre-edit value forever,
  // because nothing ever told this component to re-read `item`). Re-sync
  // every time the row is opened, so what you see is always current.
  useEffect(() => {
    if (!expanded) return;
    const freshForm = Object.fromEntries(scalarFields.map((f) => [f.key, catalogFieldValue(item, f.key)]));
    const freshListForm = Object.fromEntries(CATALOG_LIST_FIELDS.map((f) => [f.key, catalogFieldArray(item, f.key)]));
    const freshContacts = Array.isArray(item.contacts) && item.contacts.length ? item.contacts : [EMPTY_CONTACT];
    setForm(freshForm);
    setListForm(freshListForm);
    setContacts(freshContacts);
    initialFormRef.current = freshForm;
    initialListFormRef.current = freshListForm;
    initialContactsRef.current = freshContacts;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expanded, item]);

  const handleSave = async () => {
    setSaving(true);
    setSaveMsg('');
    try {
      const fields = {};
      for (const f of scalarFields) {
        if (skip[f.key]) {
          // For every other field, "skip" means leave whatever's in the DB
          // alone. Seats is the odd one out: it's a registration cap, and
          // skipping it is how an admin says "no cap" — so it must actively
          // write null (remaining() in useCapacity.js treats a non-number
          // Seats as Infinity/unlimited), not just leave an old number in
          // place still silently capping signups.
          if (f.key === 'seats') fields.seats = null;
          continue;
        }
        if (form[f.key] === initialFormRef.current[f.key]) continue; // untouched — don't resend
        let value = form[f.key];
        if (f.key === 'duration' || f.key === 'seats') {
          value = value === '' ? null : Number(value);
        } else if (f.key === 'group_size') {
          // Not-null column, defaults to 1 (individual) — unlike seats,
          // an empty box here can't mean "uncapped", so it falls back to 1.
          value = value === '' ? 1 : Math.max(1, Number(value) || 1);
        } else if (TEXTAREA_LIST_KEYS.has(f.key)) {
          value = value
            .split('\n')
            .map((line) => line.trim())
            .filter(Boolean);
        }
        fields[f.key] = value;
      }
      for (const f of CATALOG_LIST_FIELDS) {
        if (skip[f.key]) continue;
        if (JSON.stringify(listForm[f.key]) === JSON.stringify(initialListFormRef.current[f.key])) continue;
        fields[f.key] = listForm[f.key];
      }
      if (!skip.contacts) {
        const normalizedContacts = contacts
          .map((c) => ({ name: c.name.trim(), role: c.role.trim(), phone: c.phone.trim() }))
          .filter((c) => c.name || c.role || c.phone);
        if (JSON.stringify(normalizedContacts) !== JSON.stringify(initialContactsRef.current)) {
          fields.contacts = normalizedContacts;
        }
      }

      // Always resend the current skip selection as hidden_fields — this is
      // what actually makes a skipped field disappear from the public
      // events/workshop detail page (see catalogStore.js), so it needs to
      // stay in sync with `skip` on every save, not just when something
      // else also changed.
      fields.hidden_fields = allFields.filter((f) => skip[f.key]).map((f) => f.key);
      if (skip.contacts) fields.hidden_fields.push('contacts');

      const res = await fetch(`/api/admin/catalog`, {
        method: 'PATCH',
        headers: adminHeaders(session, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ id: item.id, kind: item.kind, fields }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        setSaveMsg(data.message || 'Failed to save.');
        pushToast?.(`Failed to save "${item.title || item.id}": ${data.message || 'unknown error'}`, 'error');
        return;
      }
      setSaveMsg('Saved.');
      pushToast?.(`Saved changes to "${item.title || item.id}".`);
      onSaved?.();
      setTimeout(() => onCollapse?.(), 450);
    } finally {
      setSaving(false);
    }
  };

  const inputClass =
    'w-full rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-xs text-white outline-none transition-colors focus:border-orange-500/30/60 disabled:text-white disabled:opacity-90';

  const glow = parseRgba(form.glow_color);
  const gradientStops = parseGradientStops(form.foil_gradient);

  return (
    <div className="glass-card overflow-hidden rounded-xl transition-colors hover:border-orange-500/20">
      <div
        role="button"
        tabIndex={0}
        onClick={onToggle}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onToggle();
          }
        }}
        className="flex w-full cursor-pointer items-center justify-between gap-3 p-4 text-left"
      >
        <div className="flex items-center gap-3">
          <span
            title={item.accent_color || 'No accent color set'}
            className="h-4 w-4 shrink-0 rounded-full border border-white/20"
            style={{ background: item.accent_color || 'transparent' }}
          />
          <span className="rounded-full border border-orange-500/30 bg-orange-500/10 px-3 py-1 text-[10px] uppercase tracking-wide text-amber-300">
            {item.kind}
          </span>
          <div>
            <p className="font-semibold text-white">
              {item.title || <span className="italic text-white/30">No content yet — click to add</span>}
            </p>
            <p className="font-mono text-[10px] text-white/40">
              id: {item.id} · price: {item.price} · ticket: {item.ticket_id}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 text-white/40">
          {onMove && (
            <span className="flex items-center gap-1.5">
              <button
                type="button"
                title="Move up (show earlier)"
                disabled={!canMoveUp}
                onClick={(e) => {
                  e.stopPropagation();
                  onMove('up');
                }}
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/15 bg-white/[0.04] text-white/70 transition-colors hover:border-orange-500/60 hover:bg-orange-500/15 hover:text-amber-300 disabled:opacity-20 disabled:hover:border-white/15 disabled:hover:bg-white/[0.04] disabled:hover:text-white/70"
              >
                <ChevronUp size={20} />
              </button>
              <button
                type="button"
                title="Move down (show later)"
                disabled={!canMoveDown}
                onClick={(e) => {
                  e.stopPropagation();
                  onMove('down');
                }}
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/15 bg-white/[0.04] text-white/70 transition-colors hover:border-orange-500/60 hover:bg-orange-500/15 hover:text-amber-300 disabled:opacity-20 disabled:hover:border-white/15 disabled:hover:bg-white/[0.04] disabled:hover:text-white/70"
              >
                <ChevronDown size={20} />
              </button>
            </span>
          )}
          <Pencil size={13} className="ml-1" />
          <ChevronDown size={16} className={`transition-transform ${expanded ? 'rotate-180' : ''}`} />
        </div>
      </div>

      {expanded && (
        <div>
          <div className="border-t border-white/10 p-4">
              <p className="mb-3 text-[10px] uppercase tracking-[0.2em] text-white/30">
                ID, price &amp; ticket are locked here — manage them directly in Supabase
              </p>
              <div className="mb-6 grid grid-cols-3 gap-3 rounded-xl border border-white/10 bg-white/[0.02] p-3">
                <div>
                  <label className="mb-1 block text-[10px] uppercase tracking-[0.2em] text-white/40">ID</label>
                  <p className="rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-xs text-white/50">
                    {item.id}
                  </p>
                </div>
                <div>
                  <label className="mb-1 block text-[10px] uppercase tracking-[0.2em] text-white/40">Price</label>
                  <p className="rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-xs text-white/50">
                    {item.price ?? '—'}
                  </p>
                </div>
                <div>
                  <label className="mb-1 block text-[10px] uppercase tracking-[0.2em] text-white/40">
                    Ticket ID
                  </label>
                  <p className="rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-xs text-white/50">
                    {item.ticket_id ?? '—'}
                  </p>
                </div>
              </div>

              <p className="mb-3 text-[10px] uppercase tracking-[0.2em] text-orange-400/80">
                Content fields — the glowing dot skips a field
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {CATALOG_TEXT_FIELDS.map((f) => (
                  <div key={f.key}>
                    <div className="mb-1 flex items-center justify-between">
                      <label className="text-[10px] uppercase tracking-[0.2em] text-white/40">{f.label}</label>
                      <SkipToggle
                        skipped={skip[f.key]}
                        onChange={(val) => setSkip({ ...skip, [f.key]: val })}
                      />
                    </div>
                    {f.color ? (
                      <div className="flex items-center gap-2">
                        <input
                          type="color"
                          value={HEX_COLOR_RE.test(form[f.key]) ? form[f.key] : '#ff6b00'}
                          disabled={skip[f.key]}
                          onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
                          className="h-9 w-11 shrink-0 cursor-pointer rounded-lg border border-white/15 bg-black/40 p-1 disabled:opacity-40"
                        />
                        <input
                          type="text"
                          value={form[f.key]}
                          disabled={skip[f.key]}
                          onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
                          placeholder={f.hint}
                          className={`${inputClass} disabled:opacity-90`}
                        />
                      </div>
                    ) : (
                      <input
                        type="text"
                        value={form[f.key]}
                        disabled={skip[f.key]}
                        onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
                        placeholder={f.hint}
                        className={`${inputClass} disabled:opacity-90`}
                      />
                    )}
                  </div>
                ))}
              </div>

              {/* Glow Color — hex swatch + alpha slider composing an rgba() string */}
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <label className="text-[10px] uppercase tracking-[0.2em] text-white/40">Glow Color</label>
                    <SkipToggle
                      skipped={skip.glow_color}
                      onChange={(val) => setSkip({ ...skip, glow_color: val })}
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={glow.hex}
                      disabled={skip.glow_color}
                      onChange={(e) => setForm({ ...form, glow_color: composeRgba(e.target.value, glow.alpha) })}
                      className="h-9 w-11 shrink-0 cursor-pointer rounded-lg border border-white/15 bg-black/40 p-1 disabled:opacity-40"
                    />
                    <input
                      type="range"
                      min="0"
                      max="1"
                      step="0.05"
                      value={glow.alpha}
                      disabled={skip.glow_color}
                      onChange={(e) => setForm({ ...form, glow_color: composeRgba(glow.hex, Number(e.target.value)) })}
                      className="w-full disabled:opacity-40"
                    />
                    <span
                      className="h-9 w-9 shrink-0 rounded-lg border border-white/15"
                      style={{ background: form.glow_color }}
                    />
                  </div>
                </div>

                {/* Foil Gradient — 3 hex swatches composing a linear-gradient() string */}
                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <label className="text-[10px] uppercase tracking-[0.2em] text-white/40">Foil Gradient</label>
                    <SkipToggle
                      skipped={skip.foil_gradient}
                      onChange={(val) => setSkip({ ...skip, foil_gradient: val })}
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    {gradientStops.map((stop, i) => (
                      <input
                        key={i}
                        type="color"
                        value={stop}
                        disabled={skip.foil_gradient}
                        onChange={(e) => {
                          const next = [...gradientStops];
                          next[i] = e.target.value;
                          setForm({ ...form, foil_gradient: composeGradient(next) });
                        }}
                        className="h-9 w-11 shrink-0 cursor-pointer rounded-lg border border-white/15 bg-black/40 p-1 disabled:opacity-40"
                      />
                    ))}
                    <span
                      className="h-9 w-full rounded-lg border border-white/15"
                      style={{ background: form.foil_gradient }}
                    />
                  </div>
                </div>
              </div>

              <div className="mt-3 grid grid-cols-1 gap-3">
                {CATALOG_TEXTAREA_FIELDS.map((f) => (
                  <div key={f.key}>
                    <div className="mb-1 flex items-center justify-between">
                      <label className="text-[10px] uppercase tracking-[0.2em] text-white/40">{f.label}</label>
                      <SkipToggle
                        skipped={skip[f.key]}
                        onChange={(val) => setSkip({ ...skip, [f.key]: val })}
                      />
                    </div>
                    <textarea
                      rows={3}
                      value={form[f.key]}
                      disabled={skip[f.key]}
                      onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
                      className={`${inputClass} disabled:opacity-90`}
                    />
                  </div>
                ))}

                {CATALOG_LIST_FIELDS.map((f) => (
                  <div key={f.key}>
                    <div className="mb-1 flex items-center justify-between">
                      <label className="text-[10px] uppercase tracking-[0.2em] text-white/40">{f.label}</label>
                      <SkipToggle
                        skipped={skip[f.key]}
                        onChange={(val) => setSkip({ ...skip, [f.key]: val })}
                      />
                    </div>
                    <TagListInput
                      values={listForm[f.key]}
                      disabled={skip[f.key]}
                      onChange={(vals) => setListForm({ ...listForm, [f.key]: vals })}
                      placeholder="Type and press Enter…"
                    />
                  </div>
                ))}
              </div>

              {/* Contact Details — repeatable name/role/phone rows */}
              <div className="mt-3">
                <div className="mb-1 flex items-center justify-between">
                  <label className="text-[10px] uppercase tracking-[0.2em] text-white/40">Contact Details</label>
                  <SkipToggle
                    skipped={skip.contacts}
                    onChange={(val) => setSkip({ ...skip, contacts: val })}
                  />
                </div>
                <div className={`space-y-2 ${skip.contacts ? 'opacity-90' : ''}`}>
                  {contacts.map((c, i) => (
                    <div key={i} className="grid grid-cols-1 gap-2 sm:grid-cols-[2fr_2fr_2fr_auto]">
                      <input
                        type="text"
                        value={c.name}
                        disabled={skip.contacts}
                        onChange={(e) => {
                          const next = [...contacts];
                          next[i] = { ...next[i], name: e.target.value };
                          setContacts(next);
                        }}
                        placeholder="Name"
                        className={inputClass}
                      />
                      <input
                        type="text"
                        value={c.role}
                        disabled={skip.contacts}
                        onChange={(e) => {
                          const next = [...contacts];
                          next[i] = { ...next[i], role: e.target.value };
                          setContacts(next);
                        }}
                        placeholder="Role"
                        className={inputClass}
                      />
                      <input
                        type="text"
                        value={c.phone}
                        disabled={skip.contacts}
                        onChange={(e) => {
                          const next = [...contacts];
                          next[i] = { ...next[i], phone: e.target.value };
                          setContacts(next);
                        }}
                        placeholder="Phone"
                        className={inputClass}
                      />
                      <button
                        type="button"
                        disabled={skip.contacts}
                        onClick={() => setContacts(contacts.filter((_, idx) => idx !== i))}
                        className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 text-xs text-red-300 transition-colors hover:border-red-400/60 disabled:opacity-40"
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    disabled={skip.contacts}
                    onClick={() => setContacts([...contacts, { ...EMPTY_CONTACT }])}
                    className="rounded-full border border-orange-500/30 bg-orange-500/10 px-4 py-1.5 text-[10px] font-black uppercase tracking-[0.2em] text-amber-300 transition-colors hover:border-orange-500/60 disabled:opacity-40"
                  >
                    + Add Contact
                  </button>
                </div>
              </div>

              {Number(item.group_size) > 1 && (
                <TeamRegistrationsPanel eventId={item.id} groupSize={Number(item.group_size)} session={session} />
              )}

              <div className="mt-5 flex items-center gap-3">
                <button
                  type="button"
                  onClick={handleSave}
                  disabled={saving}
                  className="btn-primary text-[10px] disabled:opacity-60"
                >
                  {saving ? 'Saving…' : 'Save Changes'}
                </button>
                {saveMsg && <span className="text-xs text-white/40">{saveMsg}</span>}
              </div>
            </div>
          </div>
        )}
    </div>
  );
}

// Per-event participant chips shown inside a registrant's own row. Unlike
// TeamRegistrationsPanel (catalog tab, one event → every team), this is one
// user → every event they're paid for, and lets an admin reassign *any*
// slot — including the leader/payer — to a different CNS-id, for both solo
// (groupSize 1) and team events. Solo events have no event_teams row at
// all, so they're rendered directly from `ownerCode` with no fetch.
function ParticipantsPanel({ eventId, title, groupSize, ownerCode, session, pushToast, onSaved }) {
  const [team, setTeam] = useState(null);
  const [editingCode, setEditingCode] = useState(null);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (groupSize <= 1) return;
    let active = true;
    fetch(`/api/admin/team?eventId=${encodeURIComponent(eventId)}`, {
      headers: adminHeaders(session),
    })
      .then((res) => res.json())
      .then((json) => {
        if (!active || !json.success) return;
        const found = (json.data || []).find(
          (t) => t.leader_unique_code === ownerCode || (t.member_codes || []).includes(ownerCode)
        );
        setTeam(found || null);
      });
    return () => {
      active = false;
    };
  }, [eventId, groupSize, ownerCode, session.callsign]);

  const codes = team
    ? [team.leader_unique_code, ...(team.member_codes || []).filter((c) => c !== team.leader_unique_code)].map(
        (c) => ({ code: c, leader: c === team.leader_unique_code })
      )
    : [{ code: ownerCode, leader: true }];

  const reassign = async (fromCode) => {
    const toCode = draft.trim().toUpperCase();
    if (!toCode) return;
    const isLeader = codes.find((c) => c.code === fromCode)?.leader;
    const warned = window.confirm(
      `Reassign "${title}" from ${fromCode} to ${toCode}?${
        isLeader ? ' This changes who the paying registrant is for this event.' : ''
      } This cannot be undone automatically. Continue?`
    );
    if (!warned) return;
    setSaving(true);
    try {
      const res = await fetch('/api/admin/reassign-registration', {
        method: 'POST',
        headers: adminHeaders(session, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ eventId, fromCode, toCode }),
      });
      const json = await res.json();
      if (!json.success) {
        pushToast?.(json.message || 'Failed to reassign.', 'error');
        return;
      }
      pushToast?.(`Reassigned ${fromCode} → ${toCode} for "${title}".`);
      setEditingCode(null);
      setDraft('');
      setTeam(json.data?.team || null);
      onSaved?.();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded-lg border border-white/10 bg-black/20 p-2.5">
      <p className="mb-1.5 truncate text-[10px] font-semibold uppercase tracking-[0.15em] text-white/40">
        {title}
        {groupSize > 1 ? <span className="text-orange-400/70"> (team)</span> : null}
      </p>
      <div className="flex flex-wrap gap-1.5">
        {codes.map(({ code, leader }) =>
          editingCode === code ? (
            <span key={code} className="flex items-center gap-1">
              <input
                autoFocus
                type="text"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="New DHN-ID"
                className="w-28 rounded-full border border-white/15 bg-black/40 px-2 py-0.5 font-mono text-[10px] text-white outline-none focus:border-orange-500/30/60"
              />
              <button
                type="button"
                disabled={saving || !draft.trim()}
                onClick={() => reassign(code)}
                className="text-[10px] font-black uppercase text-amber-300 hover:underline disabled:opacity-50"
              >
                {saving ? 'Saving…' : 'Save'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditingCode(null);
                  setDraft('');
                }}
                className="text-[10px] text-white/40 hover:text-white/70"
              >
                ×
              </button>
            </span>
          ) : (
            <span
              key={code}
              className="flex items-center gap-1 rounded-full border border-orange-500/30 bg-orange-500/10 px-2.5 py-0.5 font-mono text-[10px] text-amber-300"
            >
              {code}
              {leader ? ' (leader)' : ''}
              <button
                type="button"
                onClick={() => {
                  setEditingCode(code);
                  setDraft('');
                }}
                className="ml-0.5 text-amber-300/50 hover:text-white"
                aria-label={`Reassign ${code}`}
              >
                <Pencil size={9} />
              </button>
            </span>
          )
        )}
      </div>
    </div>
  );
}

// Read-only by default (view what each team's registrant supplied); "Edit"
// unlocks chip-editing of exactly `groupSize` CNS-ids for that one team.
function TeamRegistrationsPanel({ eventId, groupSize, session }) {
  const [teams, setTeams] = useState(null);
  const [nameByCode, setNameByCode] = useState({});
  const [error, setError] = useState('');

  const load = () => {
    fetch(`/api/admin/team?eventId=${encodeURIComponent(eventId)}`, {
      headers: adminHeaders(session),
    })
      .then((res) => res.json())
      .then((json) => {
        if (json.success) {
          setTeams(json.data);
          setNameByCode(json.nameByCode || {});
        } else setError(json.message || 'Failed to load teams.');
      })
      .catch((err) => setError(err.message));
  };

  useEffect(load, [eventId]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="mt-5 border-t border-white/10 pt-4">
      <p className="mb-3 text-[10px] uppercase tracking-[0.2em] text-orange-400/80">
        Team Registrations — {groupSize} DHN-IDs each
      </p>
      {error && <p className="mb-2 text-xs text-red-400">{error}</p>}
      {teams === null ? (
        <p className="text-xs text-white/40">Loading…</p>
      ) : teams.length === 0 ? (
        <p className="text-xs text-white/40">No teams registered for this event yet.</p>
      ) : (
        <div className="space-y-2">
          {teams.map((team) => (
            <TeamRow
              key={team.id}
              team={team}
              groupSize={groupSize}
              session={session}
              nameByCode={nameByCode}
              onSaved={load}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function TeamRow({ team, groupSize, session, nameByCode, onSaved }) {
  const [editing, setEditing] = useState(false);
  const [codes, setCodes] = useState(team.member_codes || []);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');

  const startEdit = () => {
    setCodes(team.member_codes || []);
    setMsg('');
    setEditing(true);
  };

  const addCode = () => {
    const v = draft.trim().toUpperCase();
    if (v && !codes.includes(v)) setCodes([...codes, v]);
    setDraft('');
  };

  const save = async () => {
    setSaving(true);
    setMsg('');
    try {
      const res = await fetch('/api/admin/team', {
        method: 'PATCH',
        headers: adminHeaders(session, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ id: team.id, memberCodes: codes }),
      });
      const json = await res.json();
      if (!json.success) {
        setMsg(json.message || 'Failed to save.');
        return;
      }
      setEditing(false);
      onSaved?.();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded-lg border border-white/10 bg-black/30 p-3">
      <div className="mb-1.5 flex items-center justify-between">
        <p className="font-mono text-[10px] text-white/40">
          Leader: {team.leader_unique_code}
          {nameByCode?.[team.leader_unique_code] ? ` — ${nameByCode[team.leader_unique_code]}` : ''}
        </p>
        {!editing && (
          <button
            type="button"
            onClick={startEdit}
            className="text-[10px] font-black uppercase tracking-[0.15em] text-amber-300 hover:underline"
          >
            Edit
          </button>
        )}
      </div>
      {editing ? (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-1.5">
            {codes.map((c) => (
              <span
                key={c}
                className="flex items-center gap-1 rounded-full border border-orange-500/30 bg-orange-500/10 px-2.5 py-0.5 font-mono text-[10px] text-amber-300"
              >
                {c}
                {nameByCode?.[c] ? ` — ${nameByCode[c]}` : ''}
                {c !== team.leader_unique_code && (
                  <button type="button" onClick={() => setCodes(codes.filter((x) => x !== c))} className="text-amber-300/60 hover:text-white">
                    ×
                  </button>
                )}
              </span>
            ))}
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addCode();
                }
              }}
              placeholder="DHN-XXXXXX"
              disabled={codes.length >= groupSize}
              className="flex-1 rounded-lg border border-white/15 bg-black/40 px-3 py-1.5 text-xs text-white outline-none focus:border-orange-500/30/60 disabled:opacity-40"
            />
            <button
              type="button"
              onClick={addCode}
              disabled={codes.length >= groupSize}
              className="rounded-lg border border-orange-500/30 bg-orange-500/10 px-3 text-xs text-amber-300 disabled:opacity-40"
            >
              Add
            </button>
          </div>
          <p className="text-[10px] text-white/30">
            {codes.length} / {groupSize} — must equal exactly {groupSize} to save.
          </p>
          {msg && <p className="text-[10px] text-red-400">{msg}</p>}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={save}
              disabled={saving || codes.length !== groupSize}
              className="rounded-full bg-gradient-to-r from-orange-500 to-amber-500 px-4 py-1.5 text-[10px] font-black uppercase tracking-[0.2em] text-black disabled:opacity-40"
            >
              {saving ? 'Saving…' : 'Save'}
            </button>
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="rounded-full border border-white/15 px-4 py-1.5 text-[10px] font-black uppercase tracking-[0.2em] text-white/60"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {(team.member_codes || []).map((c) => (
            <span
              key={c}
              className="rounded-full border border-white/15 bg-white/[0.03] px-2.5 py-0.5 font-mono text-[10px] text-white/60"
            >
              {c}
              {nameByCode?.[c] ? ` — ${nameByCode[c]}` : ''}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function PromoEditor({ id, promo, session, pushToast, onSaved }) {
  const [form, setForm] = useState({ ...DEFAULT_PROMOS[id], ...promo });
  const [saving, setSaving] = useState(false);

  const inputClass =
    'w-full rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-xs text-white outline-none transition-colors focus:border-orange-500/30/60 disabled:text-white disabled:opacity-90';

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await fetch('/api/admin/promo', {
        method: 'PATCH',
        headers: adminHeaders(session, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ id, fields: form }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        pushToast?.(`Failed to save promo: ${data.message || 'unknown error'}`, 'error');
        return;
      }
      pushToast?.(`Saved "${id === 'limited_drop' ? 'Limited Drop' : 'Exclusive'}" promo settings.`);
      onSaved?.();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="glass-card rounded-xl p-4">

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {PROMO_FIELDS.map((f) => (
          <div key={f.key}>
            <label className="mb-1 block text-[10px] uppercase tracking-[0.2em] text-white/40">{f.label}</label>
            <input
              type="text"
              value={form[f.key] || ''}
              onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
              className={inputClass}
            />
          </div>
        ))}
      </div>

      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-[10px] uppercase tracking-[0.2em] text-white/40">Description</label>
          <textarea
            rows={3}
            value={form.description || ''}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            className={inputClass}
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1 block text-[10px] uppercase tracking-[0.2em] text-white/40">Accent Color</label>
            <div className="flex items-center gap-2">
              <input
                type="color"
                value={/^#[0-9a-fA-F]{6}$/.test(form.accent_color) ? form.accent_color : '#ff6b00'}
                onChange={(e) => setForm({ ...form, accent_color: e.target.value })}
                className="h-9 w-11 shrink-0 cursor-pointer rounded-lg border border-white/15 bg-black/40 p-1"
              />
              <input
                type="text"
                value={form.accent_color || ''}
                onChange={(e) => setForm({ ...form, accent_color: e.target.value })}
                className={inputClass}
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-[10px] uppercase tracking-[0.2em] text-white/40">Secondary Color</label>
            <div className="flex items-center gap-2">
              <input
                type="color"
                value={/^#[0-9a-fA-F]{6}$/.test(form.secondary_color) ? form.secondary_color : '#e01b24'}
                onChange={(e) => setForm({ ...form, secondary_color: e.target.value })}
                className="h-9 w-11 shrink-0 cursor-pointer rounded-lg border border-white/15 bg-black/40 p-1"
              />
              <input
                type="text"
                value={form.secondary_color || ''}
                onChange={(e) => setForm({ ...form, secondary_color: e.target.value })}
                className={inputClass}
              />
            </div>
          </div>
        </div>
      </div>

      <div className="mt-5">
        <button
          type="button"
          onClick={handleSave}
          disabled={saving}
          className="btn-primary text-[10px] disabled:opacity-60"
        >
          {saving ? 'Saving…' : 'Save Promo Settings'}
        </button>
      </div>
    </div>
  );
}
