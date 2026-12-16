const TIQR_BASE = 'https://api.tiqr.events';

export const TIQR_TERMINAL_FAILURE_STATUSES = new Set([
  'failed',
  'payment_failed',
  'cancelled',
  'canceled',
  'expired',
  'rejected',
  'abandoned',
  'refunded',
]);

/**
 * TiQR returns all ticket and payment amounts in paise (e.g. 24900 = ₹249.00).
 * Convert cleanly to INR rupees for Supabase `registrations.amount` and UI display.
 */
export function tiqrPaiseToRupees(paise) {
  const n = Number(paise);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n) / 100;
}

/**
 * Parses `workshop_ids` / `internal_id` from a TiQR booking's `meta_data`.
 */
function parseWorkshopIdsFromMeta(meta = {}) {
  const raw = meta.workshop_ids || meta.internal_id || '';
  if (Array.isArray(raw)) {
    return raw.map((id) => String(id || '').trim()).filter(Boolean);
  }
  return String(raw)
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
}

/**
 * Parses optional JSON array fields (`item_dates`, `team_member_codes`) from TiQR `meta_data`.
 */
function parseJsonArrayField(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw.filter(Boolean);
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        return Array.isArray(parsed) ? parsed.filter(Boolean) : [];
      } catch {
        return [];
      }
    }
    return trimmed
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

/**
 * Flattens a TiQR parent booking plus any bulk `child_bookings` into uniform
 * normalized line items so both `/api/tiqr/webhook` and `/api/save-registration`
 * process every item in a multi-item bulk cart (and can recover completely even
 * if the user's browser `localStorage` was cleared during mobile UPI handoff).
 */
export function extractTiqrBookingLines(booking) {
  if (!booking || typeof booking !== 'object') return [];

  const rawEntries = [
    booking,
    ...(Array.isArray(booking.child_bookings) ? booking.child_bookings : []),
  ];

  const seenUids = new Set();
  const lines = [];

  for (const entry of rawEntries) {
    if (!entry || typeof entry !== 'object') continue;
    const uid = String(entry.uid || '').trim();
    if (uid && seenUids.has(uid)) continue;
    if (uid) seenUids.add(uid);

    const meta =
      entry.meta_data && typeof entry.meta_data === 'object'
        ? entry.meta_data
        : {};
    const qty = Math.max(1, Number(entry.quantity ?? meta.qty ?? 1) || 1);
    const ticketUnitPaise =
      entry.ticket?.final_amount ??
      entry.ticket?.amount ??
      entry.ticket_snapshot?.final_amount ??
      entry.ticket_snapshot?.amount ??
      0;
    const lineAmountRupees = tiqrPaiseToRupees(Number(ticketUnitPaise) * qty);

    lines.push({
      uid: uid || String(booking.uid || ''),
      bookingId: String(entry.booking_id || booking.booking_id || ''),
      tiqrId: String(entry.id || booking.id || ''),
      participantIdentificationId: String(
        entry.participant_identification_id ||
          entry.booking_id ||
          booking.participant_identification_id ||
          booking.booking_id ||
          ''
      ),
      status: String(entry.status || booking.status || '').toLowerCase(),
      email: String(entry.email || booking.email || '').trim().toLowerCase(),
      firstName: String(entry.first_name || booking.first_name || '').trim(),
      lastName: String(entry.last_name || booking.last_name || '').trim(),
      phone: String(entry.phone_number || booking.phone_number || '').trim(),
      title: String(entry.ticket?.type || entry.ticket_snapshot?.type || ''),
      qty,
      amountRupees: lineAmountRupees,
      meta,
      workshopIds: parseWorkshopIdsFromMeta(meta),
      itemDates: parseJsonArrayField(meta.item_dates),
      teamMemberCodes: parseJsonArrayField(meta.team_member_codes).map((c) =>
        String(c).trim().toUpperCase()
      ),
    });
  }

  return lines;
}

/**
 * Fetch booking by UID from TiQR (no auth — public participant booking endpoint).
 * @param {string} uid
 */
export async function getTiqrBookingByUid(uid) {
  const trimmed = String(uid || '').trim();
  if (!trimmed) {
    throw new Error('Booking UID is required');
  }

  const url = `${TIQR_BASE}/participant/booking/${encodeURIComponent(trimmed)}/`;
  const res = await fetch(url, {
    method: 'GET',
    headers: { 'Content-Type': 'application/json' },
    cache: 'no-store',
  });
  const data = await res.json().catch(() => ({}));

  if (!res.ok) {
    throw new Error(
      data.message || data.detail || `TiQR booking lookup failed (${res.status})`
    );
  }

  return data;
}

/**
 * Verifies a TiQR booking by UID and extracts normalized status, terminal failure
 * flags (checking both `booking.status` and `booking.payment.status`), flattened
 * bulk lines (`child_bookings`), and total ticket amount in INR rupees.
 *
 * @param {string} uid
 */
export async function verifyTiqrBookingConfirmed(uid) {
  const booking = await getTiqrBookingByUid(uid);
  const status = String(booking.status || '').toLowerCase();
  const paymentStatus = String(booking.payment?.status || '').toLowerCase();
  const confirmed = status === 'confirmed';
  const terminalFailure =
    !confirmed &&
    (TIQR_TERMINAL_FAILURE_STATUSES.has(status) ||
      TIQR_TERMINAL_FAILURE_STATUSES.has(paymentStatus));

  const lines = extractTiqrBookingLines(booking);
  const linesTotalRupees = lines.reduce((sum, l) => sum + (l.amountRupees || 0), 0);
  const totalAmountRupees =
    linesTotalRupees > 0
      ? Math.round(linesTotalRupees * 100) / 100
      : tiqrPaiseToRupees(
          booking.payment?.payment_breakdown?.ticket_price ??
            booking.ticket?.final_amount ??
            booking.ticket?.amount ??
            booking.payment?.amount ??
            0
        );

  return {
    confirmed,
    status,
    paymentStatus,
    terminalFailure,
    booking,
    lines,
    totalAmountRupees,
  };
}

/**
 * POST with redirect handling (TiQR often 301s bulk URL). No auth required.
 * @param {string} path
 * @param {object} payload
 */
export async function tiqrPost(path, payload) {
  const url = path.startsWith('http') ? path : `${TIQR_BASE}${path}`;
  const body = JSON.stringify(payload);
  const headers = { 'Content-Type': 'application/json' };
  const init = { method: 'POST', headers, body, redirect: 'manual' };

  let currentUrl = url;
  for (let hop = 0; hop < 5; hop += 1) {
    const res = await fetch(currentUrl, init);
    if (res.status < 300 || res.status >= 400) {
      return res;
    }
    const loc = res.headers.get('location');
    if (!loc) {
      return res;
    }
    currentUrl = new URL(loc, currentUrl).href;
  }

  return fetch(currentUrl, {
    method: 'POST',
    headers,
    body,
  });
}
