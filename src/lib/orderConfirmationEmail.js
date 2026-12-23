import { DHANAK_WORKSHOPS } from './dhanakWorkshops';
import { DHANAK_EVENTS } from './dhanakEvents';
import { WORKSHOP_COMBOS } from './workshopCombos';
import { MERCH_ITEMS } from '@/app/accommodation/merchData';
import {
  isMailerConfigured,
  sendDhanakOrderConfirmationEmail,
} from './dhanakMailer';

const WORKSHOP_BY_ID = Object.fromEntries(DHANAK_WORKSHOPS.map((w) => [w.id, w]));
const EVENT_BY_ID = Object.fromEntries(DHANAK_EVENTS.map((e) => [e.id, e]));
const COMBO_BY_ID = Object.fromEntries(WORKSHOP_COMBOS.map((c) => [c.id, c]));
const COMBO_NAME_SET = new Set(WORKSHOP_COMBOS.map((c) => c.name.toLowerCase()));
const MERCH_BY_ID = Object.fromEntries(MERCH_ITEMS.map((m) => [m.id, m]));

const DEFAULT_BANNER_IMAGE = '/assets/about-story/hero-phoenix.jpg';
const DEFAULT_FALLBACK_IMAGE = '/assets/dhanak-logo-solid.jpg';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Resolves the canonical public origin for email asset URLs and deep links.
 * Never returns localhost/127.0.0.1 or a third-party webhook Origin header so
 * Gmail and other external email proxies can always load images reliably.
 */
export function resolvePublicSiteUrl(req) {
  const configured = (
    process.env.NEXT_PUBLIC_SITE_URL ||
    process.env.SITE_URL ||
    ''
  ).trim();
  if (configured && !/localhost|127\.0\.0\.1/i.test(configured)) {
    return configured.replace(/\/$/, '');
  }

  const fwdHost =
    req?.headers?.get('x-forwarded-host') || req?.headers?.get('host') || '';
  const fwdProto = req?.headers?.get('x-forwarded-proto') || 'https';
  if (fwdHost && !/localhost|127\.0\.0\.1/i.test(fwdHost)) {
    return `${fwdProto}://${fwdHost}`.replace(/\/$/, '');
  }

  return 'https://www.dhanakiist.org';
}

function resolveStaticCatalogMeta(id) {
  if (!id) return null;

  const workshop = WORKSHOP_BY_ID[id];
  if (workshop) {
    return {
      title: workshop.title,
      subtitle: [workshop.eventDate || workshop.timing, workshop.venue]
        .filter(Boolean)
        .join(' · '),
      image: workshop.image || DEFAULT_BANNER_IMAGE,
    };
  }

  const event = EVENT_BY_ID[id];
  if (event) {
    return {
      title: event.title,
      subtitle: [event.section || event.category, event.venue]
        .filter(Boolean)
        .join(' · '),
      image: event.image || DEFAULT_BANNER_IMAGE,
    };
  }

  const combo = COMBO_BY_ID[id];
  if (combo) {
    const firstWorkshop = WORKSHOP_BY_ID[combo.workshopIds?.[0]];
    return {
      title: combo.name,
      subtitle: combo.description || '',
      image: firstWorkshop?.image || DEFAULT_BANNER_IMAGE,
    };
  }

  const merch = MERCH_BY_ID[id];
  if (merch) {
    return {
      title: merch.title,
      subtitle: merch.subtitle || '',
      image: merch.imageShowcase || merch.imageFront || DEFAULT_FALLBACK_IMAGE,
    };
  }

  if (id === 'delivery') {
    return {
      title: 'Delivery Fee',
      subtitle: 'Merchandise Shipping & Handling',
      image: DEFAULT_FALLBACK_IMAGE,
    };
  }

  return null;
}

async function enrichRegistrationItems({ supabase, rawItems = [] }) {
  const list = Array.isArray(rawItems) ? rawItems : [];
  if (list.length === 0) return [];

  const staticMetaById = {};
  const missingIds = [];

  for (const raw of list) {
    const id = String(raw?.internal_id || raw?.id || '').trim();
    if (!id || staticMetaById[id]) continue;
    const meta = resolveStaticCatalogMeta(id);
    if (meta) {
      staticMetaById[id] = meta;
    } else if (!missingIds.includes(id)) {
      missingIds.push(id);
    }
  }

  const dbMetaById = {};
  if (supabase && missingIds.length > 0) {
    try {
      const { data: rows } = await supabase
        .from('catalog_items')
        .select('id, title, subtitle, image, venue, event_date')
        .in('id', missingIds);

      for (const row of rows || []) {
        dbMetaById[row.id] = {
          title: row.title || row.id,
          subtitle: [row.event_date || row.subtitle, row.venue]
            .filter(Boolean)
            .join(' · '),
          image: row.image || DEFAULT_BANNER_IMAGE,
        };
      }
    } catch {
      // Non-fatal fallback to raw item fields & banner image
    }
  }

  return list.map((raw) => {
    const id = String(raw?.internal_id || raw?.id || '').trim();
    const qty = Math.max(1, Number(raw?.qty) || 1);
    const amount =
      raw?.amount != null
        ? Math.round((Number(raw.amount) || 0) * 100) / 100
        : raw?.unitPrice != null
          ? Math.round((Number(raw.unitPrice) || 0) * qty * 100) / 100
          : 0;

    const meta = staticMetaById[id] || dbMetaById[id] || null;
    const incomingTitle = String(raw?.title || '').trim();
    const hasCustomMerchSize =
      id.startsWith('merch') && /\((XS|S|M|L|XL|2XL|3XL)\)\s*$/i.test(incomingTitle);
    const isGenericOrComboLabel =
      !incomingTitle ||
      incomingTitle === id ||
      (meta?.title && COMBO_NAME_SET.has(incomingTitle.toLowerCase()));

    const title = hasCustomMerchSize
      ? incomingTitle
      : isGenericOrComboLabel
        ? meta?.title || incomingTitle || id || 'Dhanak Pass'
        : meta?.title || incomingTitle;

    return {
      id,
      title,
      subtitle: meta?.subtitle || '',
      image: meta?.image || DEFAULT_BANNER_IMAGE,
      qty,
      amount,
      dates: Array.isArray(raw?.dates) ? raw.dates.filter(Boolean) : [],
    };
  });
}

async function claimRegistrationOrderEmail(supabase, email, bookingUid) {
  const { data: current, error: fetchErr } = await supabase
    .from('registrations')
    .select('details')
    .eq('email', email)
    .maybeSingle();

  if (fetchErr || !current) return { claimed: false };

  const currentDetails =
    current.details && typeof current.details === 'object' ? current.details : {};
  const sentList = Array.isArray(currentDetails.order_emails_sent)
    ? currentDetails.order_emails_sent.map(String)
    : [];

  if (sentList.includes(bookingUid)) {
    return { claimed: false, reason: 'already_sent' };
  }

  const nextSent = [...sentList, bookingUid];
  const nextDetails = { ...currentDetails, order_emails_sent: nextSent };

  // Row-locked conditional update ensures concurrent webhook + redirect
  // notifications for the same booking UID never send duplicate emails.
  // Handle `details IS NULL` explicitly because PostgreSQL evaluates
  // `NOT (NULL @> ...)` as NULL (falsy) and would match zero rows.
  let updateQuery = supabase
    .from('registrations')
    .update({ details: nextDetails })
    .eq('email', email);

  updateQuery =
    current.details == null
      ? updateQuery.is('details', null)
      : updateQuery.not('details', 'cs', JSON.stringify({ order_emails_sent: [bookingUid] }));

  const { data: updated, error: updateErr } = await updateQuery.select('id');

  if (updateErr || !updated || updated.length === 0) {
    console.warn('[orderConfirmationEmail] claim not acquired:', {
      email,
      bookingUid,
      error: updateErr?.message || null,
    });
    return { claimed: false, reason: 'concurrent_claim' };
  }

  return { claimed: true };
}

async function releaseRegistrationOrderEmailClaim(supabase, email, bookingUid) {
  try {
    const { data: current } = await supabase
      .from('registrations')
      .select('details')
      .eq('email', email)
      .maybeSingle();

    if (!current?.details || typeof current.details !== 'object') return;
    const sentList = Array.isArray(current.details.order_emails_sent)
      ? current.details.order_emails_sent.map(String)
      : [];
    const nextSent = sentList.filter((uid) => uid !== bookingUid);
    if (nextSent.length === sentList.length) return;

    await supabase
      .from('registrations')
      .update({
        details: { ...current.details, order_emails_sent: nextSent },
      })
      .eq('email', email);
  } catch {
    // Best-effort rollback only
  }
}

/**
 * Claims and dispatches the custom Dhanak order confirmation email exactly once
 * per TiQR booking UID. Non-fatal: SMTP issues never roll back or fail the
 * confirmed payment/registration response.
 */
export async function sendRegistrationOrderEmailOnce({
  supabase,
  req,
  email,
  bookingUid,
  bookingRef,
  participantName,
  passCode,
  rawItems,
  totalAmountRupees,
}) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanUid = String(bookingUid || '').trim();

  if (!isMailerConfigured() || !cleanEmail || !cleanUid || !supabase) {
    console.warn('[orderConfirmationEmail] skipped:', {
      mailerConfigured: isMailerConfigured(),
      hasEmail: Boolean(cleanEmail),
      hasUid: Boolean(cleanUid),
    });
    return { sent: false, skipped: 'unconfigured_or_missing_args' };
  }

  try {
    const claim = await claimRegistrationOrderEmail(supabase, cleanEmail, cleanUid);
    if (!claim.claimed) {
      return { sent: false, skipped: claim.reason || 'not_claimed' };
    }

    const enrichedItems = await enrichRegistrationItems({
      supabase,
      rawItems,
    });

    if (enrichedItems.length === 0) {
      await releaseRegistrationOrderEmailClaim(supabase, cleanEmail, cleanUid);
      return { sent: false, skipped: 'no_items' };
    }

    const siteUrl = resolvePublicSiteUrl(req);
    await sendDhanakOrderConfirmationEmail({
      to: cleanEmail,
      participantName,
      passCode,
      bookingUid: cleanUid,
      bookingRef: bookingRef || cleanUid,
      items: enrichedItems,
      totalAmount: totalAmountRupees,
      isFoodFest: false,
      siteUrl,
    });

    return { sent: true };
  } catch (err) {
    await releaseRegistrationOrderEmailClaim(supabase, cleanEmail, cleanUid);
    console.warn('[orderConfirmationEmail] non-fatal email send failure:', err?.message || err);
    return { sent: false, error: err?.message || 'email_failed' };
  }
}

/**
 * Dispatches a Food Fest order confirmation email with stall item imagery and
 * thank-you message via the custom Dhanak mailer. Non-fatal on failure.
 */
export async function sendFoodfestOrderEmail({
  supabase,
  req,
  email,
  bookingUid,
  participantName,
  rawItems = [],
  totalAmountRupees = 0,
}) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!isMailerConfigured() || !cleanEmail) {
    return { sent: false, skipped: 'unconfigured_or_no_email' };
  }

  try {
    const itemList = Array.isArray(rawItems) ? rawItems : [];
    const uuidIds = [
      ...new Set(
        itemList
          .map((i) => String(i?.item_id || i?.id || '').trim())
          .filter((id) => UUID_RE.test(id))
      ),
    ];

    const imageByItemId = {};
    if (supabase && uuidIds.length > 0) {
      try {
        const { data: rows } = await supabase
          .from('foodfest_items')
          .select('id, name, image_url')
          .in('id', uuidIds);
        for (const row of rows || []) {
          imageByItemId[row.id] = {
            name: row.name,
            image: row.image_url,
          };
        }
      } catch {
        // Non-fatal fallback
      }
    }

    const enrichedItems = itemList.map((raw) => {
      const itemId = String(raw?.item_id || raw?.id || '').trim();
      const dbMeta = imageByItemId[itemId];
      const qty = Math.max(1, Number(raw?.qty) || 1);
      const unitPrice = Number(raw?.price ?? raw?.unitPrice ?? 0) || 0;
      const amount = Math.round(unitPrice * qty * 100) / 100;
      return {
        id: itemId || 'food-item',
        title: String(raw?.name || dbMeta?.name || 'Food Fest Item').trim(),
        subtitle: raw?.stall_name ? `Stall: ${raw.stall_name}` : 'DHANAK Food Fest',
        image: raw?.image || raw?.image_url || dbMeta?.image || DEFAULT_BANNER_IMAGE,
        qty,
        amount,
        dates: [],
      };
    });

    if (enrichedItems.length === 0) {
      return { sent: false, skipped: 'no_items' };
    }

    const siteUrl = resolvePublicSiteUrl(req);
    await sendDhanakOrderConfirmationEmail({
      to: cleanEmail,
      participantName,
      bookingUid,
      bookingRef: bookingUid,
      items: enrichedItems,
      totalAmount: totalAmountRupees,
      isFoodFest: true,
      siteUrl,
    });

    return { sent: true };
  } catch (err) {
    console.warn('[orderConfirmationEmail] foodfest email warning:', err?.message || err);
    return { sent: false, error: err?.message || 'email_failed' };
  }
}
