// Shared TiQR checkout helper — restores Conscientia's TiQR Events gateway
// (`https://api.tiqr.events`) while preserving Dhanak 2027's cart review,
// workshop combo ticket mapping, and pre-payment team roster support.

import { CHECKOUT_STORAGE_KEYS } from './checkoutKeys';
import { getTicketMap } from './ticketStore';
import { calculateCartPricing } from './workshopCombos';

export { CHECKOUT_STORAGE_KEYS };

export const PAYMENT_WINDOW_MS = 5 * 60 * 1000;

/**
 * Formats Indian phone numbers for TiQR's participant booking API.
 * Preserves an existing leading "+" country code; strips leading 0 on
 * 11-digit Indian numbers (09876543210 -> +919876543210); prefixes "+91"
 * for standard 10-digit Indian numbers.
 */
export function formatTiqrPhone(phone) {
  const raw = String(phone || '').trim();
  if (!raw) return '';
  if (raw.startsWith('+')) return `+${raw.slice(1).replace(/\D/g, '')}`;
  let digits = raw.replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('0')) {
    digits = digits.slice(1);
  }
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length === 12 && digits.startsWith('91')) return `+${digits}`;
  return raw;
}

/**
 * Persists checkout items, registrant details, and draft team rosters to
 * localStorage so `/payment` and `/payment-success` have the exact cart line
 * breakdown even across off-site redirects to TiQR.
 */
export function saveCheckoutSessionToStorage(cartItems, details, teams = null) {
  if (typeof window === 'undefined') return;
  const email = (details?.email || '').trim().toLowerCase();
  window.localStorage.setItem('registration_email', email);
  window.localStorage.setItem(
    'selected_workshops',
    JSON.stringify(cartItems.map((i) => i.id))
  );
  window.localStorage.setItem(
    'selected_workshops_meta',
    JSON.stringify(
      cartItems.map((i) => ({
        id: i.id,
        kind: i.kind || 'event',
        title: i.title || '',
        qty: Number(i.qty) || 1,
        unitPrice: i.unitPrice ?? null,
        ticketId: i.ticketId ?? null,
        groupSize: Number(i.groupSize) || 1,
        dates: i.dates || i.details?.dates || [],
      }))
    )
  );
  window.localStorage.setItem(
    'registration_details',
    JSON.stringify({ ...(details || {}), email })
  );
  if (teams && typeof teams === 'object' && Object.keys(teams).length > 0) {
    window.localStorage.setItem('dhanak_draft_teams', JSON.stringify(teams));
  } else {
    window.localStorage.removeItem('dhanak_draft_teams');
  }
}

/**
 * Saves checkout session and opens the Dhanak Payment Review page (`/payment`),
 * where the registrant confirms their order summary and launches TiQR Checkout.
 */
export async function openPaymentReview(cartItems, details, teams = null, router = null) {
  saveCheckoutSessionToStorage(cartItems, details, teams);
  if (router && typeof router.push === 'function') {
    router.push('/payment');
    return;
  }
  window.location.assign('/payment');
}

/**
 * TiQR puts the checkout link in different places for single vs bulk responses.
 * @param {object} data
 * @param {string[]} [excludeUrls] - values to ignore (e.g. the callback_url we
 *   sent, which TiQR echoes back and which otherwise matches the url-key fallback)
 */
export function pickTiqrPaymentUrl(data, excludeUrls = []) {
  if (!data || typeof data !== 'object') return '';

  const ok = (u) =>
    typeof u === 'string' &&
    (u.startsWith('https://') || u.startsWith('http://')) &&
    u.length > 10;

  const candidates = [
    data.url_to_redirect,
    data.urlToRedirect,
    data.redirect_url,
    data.payment_url,
    data.checkout_url,
    data.pay_url,
    data.payment?.url_to_redirect,
    data.payment?.payment_url,
    data.payment?.url,
    data.booking?.payment?.url_to_redirect,
    data.booking?.payment_url,
  ];

  for (const u of candidates) {
    if (ok(u)) return u;
  }

  if (Array.isArray(data.bookings)) {
    for (const b of data.bookings) {
      const u =
        b?.payment?.url_to_redirect || b?.payment_url || b?.url_to_redirect;
      if (ok(u)) return u;
    }
  }

  // Fallback: TiQR has moved the checkout link before without notice, so scan
  // the whole payload for any string under a url/link/redirect-ish key.
  // Exclude "callback"-ish keys and the callback_url we sent, since TiQR
  // echoes the request back and that is NOT the payment gateway link.
  const urlKeyPattern = /url|link|redirect/i;
  const callbackKeyPattern = /callback/i;
  const seen = new Set();
  const stack = [data];
  while (stack.length) {
    const node = stack.pop();
    if (!node || typeof node !== 'object' || seen.has(node)) continue;
    seen.add(node);
    for (const [key, value] of Object.entries(node)) {
      if (
        typeof value === 'string' &&
        urlKeyPattern.test(key) &&
        !callbackKeyPattern.test(key) &&
        !excludeUrls.includes(value) &&
        ok(value)
      ) {
        return value;
      }
      if (value && typeof value === 'object') stack.push(value);
    }
  }

  return '';
}

function normalizeTicketId(raw) {
  if (raw == null || raw === '') return null;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function extractTeamMemberCodes(teams, eventId) {
  if (!teams || typeof teams !== 'object') return [];
  const entry = Array.isArray(teams)
    ? teams.find((t) => t?.eventId === eventId)
    : teams[eventId];
  if (!entry) return [];
  const raw = Array.isArray(entry.memberCodes)
    ? entry.memberCodes
    : Array.isArray(entry.members)
      ? entry.members.map((m) => (typeof m === 'string' ? m : m?.code))
      : [];
  return [...new Set(raw.map((c) => String(c || '').trim().toUpperCase()).filter(Boolean))];
}

function extractTiqrErrorMessage(data, bookings = [], status = 0) {
  const collected = [];
  const walk = (node, prefix = '') => {
    if (!node) return;
    if (typeof node === 'string') {
      const t = node.trim();
      if (t) collected.push(prefix ? `${prefix}: ${t}` : t);
      return;
    }
    if (Array.isArray(node)) {
      for (const entry of node) walk(entry, prefix);
      return;
    }
    if (typeof node === 'object') {
      for (const [k, v] of Object.entries(node)) {
        if (k === 'details' || k === 'status') continue;
        walk(v, prefix ? `${prefix}.${k}` : k);
      }
    }
  };

  if (data && typeof data === 'object') {
    if (typeof data.message === 'string' && data.message.trim()) {
      collected.push(data.message.trim());
    } else if (typeof data.detail === 'string' && data.detail.trim()) {
      collected.push(data.detail.trim());
    } else {
      walk(data);
    }
  }

  const rawJoined = collected.slice(0, 4).join(' · ');
  const sentTicketIds = [...new Set(bookings.map((b) => b.ticket).filter(Boolean))];
  const looksLikeMissingTicket =
    /invalid pk|does not exist|invalid response/i.test(rawJoined) || status === 500;

  if (looksLikeMissingTicket && sentTicketIds.length > 0) {
    return `TiQR rejected ticket ID(s) [${sentTicketIds.join(', ')}]${rawJoined ? ` (${rawJoined})` : ''}. Create real tickets in the TiQR Organizer Dashboard and update their ticket_id in Supabase (public.tickets) or /admin → Tickets.`;
  }

  return (
    rawJoined ||
    'We could not start TiQR payment. Please verify the TiQR ticket IDs and try again.'
  );
}

/**
 * Books one TiQR line per cart item (or per configured combo ticket when a
 * named workshop combo has a real TiQR `ticket_id` in `public.tickets`) and
 * redirects the browser to TiQR's hosted payment page.
 * Throws with a user-facing message on failure.
 *
 * @param {Array<{id:string, kind?:string, ticketId?:number, title?:string, qty?:number, unitPrice?:number, groupSize?:number, dates?:string[], details?:object}>} cartItems
 * @param {{ name:string, email:string, phone:string, college?:string, college_id?:string, aadhaar_number?:string, city?:string, gender?:string, userId?:string, unique_code?:string }} details
 * @param {object|null} [teams]
 */
const CLOSED_WORKSHOP_IDS = new Set(['rovervision-ai']);

export async function startTiqrCheckout(cartItems, details, teams = null) {
  if (!Array.isArray(cartItems) || cartItems.length === 0) {
    throw new Error('Your cart is empty. Add at least one item before paying.');
  }

  const closedItem = cartItems.find((i) => CLOSED_WORKSHOP_IDS.has(i?.id));
  if (closedItem) {
    throw new Error(
      `Registrations for ${closedItem.title || 'this workshop'} are closed. Please remove it from your cart before proceeding.`
    );
  }

  const cleanEmail = String(details?.email || '').trim().toLowerCase();
  const cleanName = String(details?.name || '').trim();
  const formattedPhone = formatTiqrPhone(details?.phone || '');

  if (!cleanEmail || !cleanName || !formattedPhone) {
    throw new Error(
      'Please complete your name, email, and phone number before proceeding to payment.'
    );
  }

  // Pull live ticket_id mappings from Supabase `public.tickets` (bypassing stale
  // in-memory cache) so admin updates immediately take effect at checkout.
  let ticketMap = {};
  try {
    ticketMap = (await getTicketMap({ forceRefresh: true })) || {};
  } catch (err) {
    console.warn('[TiQR] Could not fetch live ticketMap, falling back to cart ticketIds:', err);
  }

  const callback_url = `${window.location.origin}/payment-success`;

  const nameParts = cleanName.split(/\s+/).filter(Boolean);
  const firstName = nameParts[0] || cleanName;
  const lastName = nameParts.slice(1).join(' ');

  const metaBase = (extra) => ({
    name: cleanName,
    email: cleanEmail,
    phone: details.phone || formattedPhone,
    college: details.college || '',
    college_id: details.college_id || '',
    aadhaar_number: details.aadhaar_number || '',
    city: details.city || '',
    gender: details.gender || '',
    user_id: details.userId || details.user_id || '',
    unique_code: details.unique_code || '',
    is_new_registration: 'true',
    ...extra,
  });

  // Check if any applied named workshop combo (`space-combo`, `uav-combo`,
  // `rover-combo`) has a dedicated TiQR ticket_id configured in `public.tickets`.
  // When configured, bundle those workshops under the single discounted combo
  // TiQR ticket; otherwise fall back cleanly to individual workshop tickets.
  const pricing = calculateCartPricing(cartItems);
  const bundledWorkshopIds = new Set();
  const bookings = [];
  const missingTicketTitles = [];

  for (const combo of pricing.appliedCombos || []) {
    const comboTicketId =
      normalizeTicketId(ticketMap[combo.id]) ??
      (combo.comboPrice != null
        ? normalizeTicketId(ticketMap[`basic-combo-${combo.comboPrice}`])
        : null);
    if (comboTicketId && Array.isArray(combo.workshopIds) && combo.workshopIds.length > 0) {
      combo.workshopIds.forEach((wid) => bundledWorkshopIds.add(wid));
      bookings.push({
        first_name: firstName,
        ...(lastName ? { last_name: lastName } : {}),
        email: cleanEmail,
        phone_number: formattedPhone,
        ticket: comboTicketId,
        quantity: 1,
        meta_data: metaBase({
          internal_id: combo.id,
          workshop_ids: combo.workshopIds.join(','),
          catalog_kind: 'combo',
          is_combo: 'true',
          combo_name: combo.name,
          qty: 1,
        }),
      });
    }
  }

  for (const item of cartItems) {
    if (bundledWorkshopIds.has(item.id)) continue;

    const resolvedTicketId =
      normalizeTicketId(ticketMap[item.id]) ?? normalizeTicketId(item.ticketId);

    if (!resolvedTicketId) {
      missingTicketTitles.push(item.title || item.id);
      continue;
    }

    const dates = Array.isArray(item.dates)
      ? item.dates
      : Array.isArray(item.details?.dates)
        ? item.details.dates
        : [];
    const teamCodes = extractTeamMemberCodes(teams, item.id);

    bookings.push({
      first_name: firstName,
      ...(lastName ? { last_name: lastName } : {}),
      email: cleanEmail,
      phone_number: formattedPhone,
      ticket: resolvedTicketId,
      quantity: Number(item.qty) || 1,
      meta_data: metaBase({
        internal_id: item.id,
        workshop_ids: item.id,
        catalog_kind: item.kind || 'event',
        qty: Number(item.qty) || 1,
        item_dates: dates.length > 0 ? JSON.stringify(dates) : '',
        ...(teamCodes.length > 0
          ? { team_member_codes: JSON.stringify(teamCodes) }
          : {}),
      }),
    });
  }

  if (missingTicketTitles.length > 0) {
    throw new Error(
      `TiQR ticket ID is not configured yet for: ${missingTicketTitles.join(', ')}. Please configure their TiQR ticket IDs in Supabase (public.tickets) or the Admin Tickets tab.`
    );
  }

  const body =
    bookings.length > 1
      ? { bookings, callback_url }
      : { ...bookings[0], callback_url };

  const res = await fetch('/api/tiqr', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  const data = await res.json().catch(() => ({}));

  if (!res.ok) {
    throw new Error(extractTiqrErrorMessage(data, bookings, res.status));
  }

  const redirectUrl = pickTiqrPaymentUrl(data, [callback_url]);

  // TiQR's bulk endpoint returns the same shape as a single booking:
  // `{ booking, payment }` (with `booking.uid`), or top-level `uid`.
  const finalUid = data.booking?.uid || data.uid || '';

  // Free (₹0) tickets come back from TiQR already `status: 'confirmed'`
  // with an empty `payment` object — no hosted checkout redirect is needed.
  const isAlreadyConfirmed =
    String(data.booking?.status || data.status || '').toLowerCase() ===
    'confirmed';

  if (!redirectUrl && !isAlreadyConfirmed) {
    console.error('[TiQR] no checkout link found in response', data);
    throw new Error(
      'TiQR booking was created, but no checkout link was returned. Please try again.'
    );
  }

  saveCheckoutSessionToStorage(cartItems, { ...details, email: cleanEmail }, teams);
  window.localStorage.setItem('tiqr_booking_uid', finalUid || '');
  window.localStorage.setItem('tiqr_booking_created_at', String(Date.now()));
  window.localStorage.setItem('tiqr_booking_payment_url', redirectUrl || '');

  window.location.href = redirectUrl
    ? redirectUrl
    : `${window.location.origin}/payment-success?uid=${encodeURIComponent(finalUid)}`;
}
