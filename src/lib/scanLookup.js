// Shared "resolve a DHN-id into a full attendee record" lookup, used by both
// /api/scan (peer scanning on the profile page) and /api/admin/checkin (the
// admin Check In tab) so the two scanners return the same shape of data.
//
// Caches ticket types + catalog titles in memory for 5 minutes so rapid
// gate check-ins don't re-query the whole catalog on every single scan.

const CATALOG_CACHE_TTL_MS = 5 * 60 * 1000;
let catalogMetaCache = null;
let catalogMetaFetchedAt = 0;

export async function getCachedScanCatalogMeta(supabase) {
  const now = Date.now();
  if (catalogMetaCache && now - catalogMetaFetchedAt < CATALOG_CACHE_TTL_MS) {
    return catalogMetaCache;
  }

  const [{ data: tickets, error: ticketsError }, { data: catalogItems, error: catalogError }] =
    await Promise.all([
      supabase.from('tickets').select('id, type').in('type', ['workshop', 'event', 'merch', 'addon']),
      supabase.from('catalog_items').select('id, title'),
    ]);

  if (ticketsError) throw new Error(ticketsError.message);
  if (catalogError) throw new Error(catalogError.message);

  const titleById = new Map((catalogItems || []).map((item) => [String(item.id), item.title]));
  const ticketList = tickets || [];

  catalogMetaCache = { ticketList, titleById };
  catalogMetaFetchedAt = now;
  return catalogMetaCache;
}

/**
 * Formats an already-fetched profile + registration into the unified scanner
 * payload without issuing duplicate database round-trips.
 */
export function formatScanResult(profile, registration, catalogMeta) {
  const { ticketList = [], titleById = new Map() } = catalogMeta || {};
  const bookedIds = Array.isArray(registration?.workshop_ids) ? registration.workshop_ids : [];
  const bookedIdSet = new Set(bookedIds.map(String));

  const registeredTitles = (kind) =>
    ticketList
      .filter((ticket) => ticket.type === kind && bookedIdSet.has(String(ticket.id)))
      .map((ticket) => titleById.get(String(ticket.id)) || ticket.id);

  const workshops = registeredTitles('workshop');
  const events = registeredTitles('event');

  const itemsPaid = Array.isArray(registration?.details?.items_paid)
    ? registration.details.items_paid
    : [];
  const paidMerch = itemsPaid
    .filter((it) => String(it?.internal_id || '').startsWith('merch-'))
    .map((it) => {
      const label = it.title || titleById.get(String(it.internal_id)) || it.internal_id;
      const qty = Number(it.qty) || 1;
      return qty > 1 ? `${label} x${qty}` : label;
    });
  if (paidMerch.length === 0) {
    for (const id of bookedIdSet) {
      if (id.startsWith('merch-')) {
        paidMerch.push(titleById.get(id) || id);
      }
    }
  }
  const hasDelivery = bookedIdSet.has('delivery');
  const merchSummary = [
    profile.merch_selection || null,
    ...paidMerch,
    hasDelivery ? 'Home Delivery' : null,
  ]
    .filter(Boolean)
    .filter((v, idx, arr) => arr.indexOf(v) === idx)
    .join(' · ');

  return {
    name: profile.name || null,
    unique_code: profile.unique_code,
    email: profile.email || registration?.email || null,
    phone: profile.phone || null,
    college: profile.college || null,
    college_id: profile.college_id || null,
    aadhaar_number: profile.aadhaar_number || null,
    city: profile.city || null,
    gender: profile.gender || null,
    address: profile.address || null,
    accommodation_room: profile.accommodation_room || null,
    accommodation_checkin: profile.accommodation_checkin || null,
    accommodation_checkout: profile.accommodation_checkout || null,
    merch_selection: merchSummary || null,
    checked_in_at: profile.checked_in_at || null,
    payment_status: registration?.payment_status || null,
    amount_paid: registration?.amount ?? null,
    workshops,
    events,
    user_id: profile.user_id,
  };
}

export async function lookupByUniqueCode(supabase, code) {
  const normalized = String(code || '').trim().toUpperCase();
  if (!normalized) return null;

  const { data: profile, error } = await supabase
    .from('profiles')
    .select('*')
    .eq('unique_code', normalized)
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!profile) return null;

  const [{ data: registration, error: registrationError }, catalogMeta] = await Promise.all([
    supabase
      .from('registrations')
      .select('email, workshop_ids, details, payment_status, amount')
      .eq('user_id', profile.user_id)
      .maybeSingle(),
    getCachedScanCatalogMeta(supabase),
  ]);

  if (registrationError) throw new Error(registrationError.message);
  return formatScanResult(profile, registration, catalogMeta);
}
