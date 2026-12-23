import { NextResponse } from 'next/server';
import { createServerSupabase } from '../../_supabase-server';
import {
  getTiqrBookingByUid,
  extractTiqrBookingLines,
  tiqrPaiseToRupees,
} from '@/lib/tiqr';
import { getRegistrationCnsId } from '@/lib/guestCns';
import { findAuthUserIdByEmail } from '@/lib/registrationLookup';
import { persistCheckoutTeams } from '@/lib/eventTeams';
import { sendRegistrationOrderEmailOnce } from '@/lib/orderConfirmationEmail';

/**
 * TiQR webhook: only upsert when booking status is confirmed on TiQR's API.
 * Handles single bookings, bulk bookings (`child_bookings`), and array payloads,
 * converts TiQR paise amounts into INR rupees, deduplicates against client-side
 * `/api/save-registration` writes, and persists `event_teams` rosters.
 */
function extractBookingNotifications(body) {
  if (Array.isArray(body)) return body;
  if (Array.isArray(body?.bookings)) return body.bookings;
  return [body];
}

function isLineAlreadyRecorded(existingItemsPaid, uidsToCheck, internalId) {
  const uidSet = new Set(uidsToCheck.filter(Boolean));
  if (uidSet.size === 0) return false;
  return existingItemsPaid.some((entry) => {
    if (!entry) return false;
    const bUid = String(entry.booking_uid || '');
    const tUid = String(entry.tiqr_booking_uid || '');
    for (const uid of uidSet) {
      if (tUid === uid || bUid === uid) {
        if (!internalId || !entry.internal_id || entry.internal_id === internalId) {
          return true;
        }
      }
      if (internalId && bUid === `${uid}:${internalId}`) return true;
    }
    return false;
  });
}

async function processBookingNotification(supabase, notification, req) {
  const meta = notification?.meta_data || notification?.metadata || {};

  const bookingUid =
    notification?.booking_uid ||
    notification?.uid ||
    meta.booking_uid ||
    meta.bookingUid ||
    '';

  const bookingStatus = String(
    notification?.booking_status ||
      notification?.status ||
      meta.booking_status ||
      meta.bookingStatus ||
      ''
  ).toLowerCase();

  if (!bookingUid) {
    return { saved: false, reason: 'no_booking_uid' };
  }

  if (bookingStatus && bookingStatus !== 'confirmed') {
    return { saved: false, reason: bookingStatus, bookingUid };
  }

  const booking = await getTiqrBookingByUid(bookingUid);
  const tiqrStatus = String(booking.status || '').toLowerCase();

  if (tiqrStatus !== 'confirmed') {
    return { saved: false, reason: `tiqr_status_${tiqrStatus}`, bookingUid };
  }

  const email = String(booking.email || '').trim().toLowerCase();
  if (!email) {
    return { saved: false, reason: 'no_email', bookingUid };
  }

  // Flatten parent booking + all bulk `child_bookings` so multi-item carts never lose items
  const parentUid = String(booking.uid || bookingUid);
  const lines = extractTiqrBookingLines(booking);
  const allWorkshopIds = [...new Set(lines.flatMap((l) => l.workshopIds))];

  const { data: existing } = await supabase
    .from('registrations')
    .select('workshop_ids, details, user_id, amount, payment_id')
    .eq('email', email)
    .maybeSingle();

  const existingIds = Array.isArray(existing?.workshop_ids)
    ? existing.workshop_ids
    : [];
  const finalWorkshopIds = [...new Set([...existingIds, ...allWorkshopIds])];

  const existingDetails =
    existing?.details && typeof existing.details === 'object'
      ? existing.details
      : {};
  const existingItemsPaid = Array.isArray(existingDetails.items_paid)
    ? existingDetails.items_paid
    : [];

  const DAY_TRACKED_IDS = new Set([
    'breakfast',
    'lunch',
    'dinner',
    'accommodation',
  ]);
  const addedEntries = [];

  for (const line of lines) {
    const lineIds = line.workshopIds;
    if (lineIds.length === 0) continue;

    const perIdAmount =
      lineIds.length > 0
        ? Math.round((line.amountRupees / lineIds.length) * 100) / 100
        : line.amountRupees;

    for (const id of lineIds) {
      if (isLineAlreadyRecorded(existingItemsPaid, [line.uid, parentUid], id)) {
        continue;
      }
      addedEntries.push({
        internal_id: id,
        title: line.title || id,
        booking_uid: `${line.uid}:${id}`,
        tiqr_booking_uid: line.uid,
        booking_id: line.bookingId,
        qty: line.qty || 1,
        amount: perIdAmount,
        dates: line.itemDates,
        needs_day_selection:
          DAY_TRACKED_IDS.has(id) &&
          line.itemDates.length === 0 &&
          (line.qty || 1) > 0,
        recorded_at: new Date().toISOString(),
      });
    }
  }

  const addedAmount = addedEntries.reduce(
    (sum, item) => sum + (Number(item.amount) || 0),
    0
  );
  const finalAmount =
    Math.round(((Number(existing?.amount) || 0) + addedAmount) * 100) / 100;
  const newItemsPaid = [...existingItemsPaid, ...addedEntries];

  const parentMeta =
    booking.meta_data && typeof booking.meta_data === 'object'
      ? booking.meta_data
      : {};

  const details = {
    ...existingDetails,
    ...parentMeta,
    payment_method: existingDetails.payment_method || 'TiQR',
    items_paid: newItemsPaid,
    tiqr_booking_uid: parentUid,
    tiqr_booking_id: String(booking.id || ''),
    tiqr_participant_identification_id:
      booking.participant_identification_id || booking.booking_id || '',
    name:
      parentMeta.name ||
      existingDetails.name ||
      [booking.first_name, booking.last_name].filter(Boolean).join(' ').trim(),
    phone: parentMeta.phone || existingDetails.phone || booking.phone_number || '',
  };

  const finalUserId =
    parentMeta.user_id ||
    existing?.user_id ||
    (await findAuthUserIdByEmail(supabase, email));

  details.unique_code = await getRegistrationCnsId(supabase, {
    userId: finalUserId,
    existingCode: existingDetails.unique_code || parentMeta.unique_code,
  });

  if (Array.isArray(existingDetails.order_emails_sent)) {
    details.order_emails_sent = existingDetails.order_emails_sent;
  }

  const { error } = await supabase.from('registrations').upsert(
    [
      {
        email,
        user_id: finalUserId,
        workshop_ids: finalWorkshopIds,
        details,
        payment_id: parentUid,
        order_id: booking.booking_id || '',
        amount: finalAmount,
        status: 'confirmed',
        payment_status: 'paid',
        updated_at: new Date().toISOString(),
      },
    ],
    { onConflict: 'email' }
  );

  if (error) {
    console.error('[tiqr/webhook] supabase', error);
    return {
      saved: false,
      reason: 'supabase_error',
      bookingUid,
      error: error.message,
    };
  }

  // Persist pre-payment team rosters carried in parent or child `meta_data`
  if (finalUserId) {
    const teamMap = {};
    for (const line of lines) {
      if (line.teamMemberCodes.length > 0 && line.workshopIds.length > 0) {
        for (const evId of line.workshopIds) {
          teamMap[evId] = {
            leaderCode: details.unique_code || '',
            memberCodes: line.teamMemberCodes,
          };
        }
      }
    }
    if (Object.keys(teamMap).length > 0) {
      try {
        await persistCheckoutTeams(supabase, {
          teams: teamMap,
          leaderUserId: finalUserId,
          fallbackLeaderCode: details.unique_code || '',
          req,
        });
      } catch (teamErr) {
        console.warn('[tiqr/webhook] event_teams sync warning:', teamErr.message);
      }
    }
  }

  const bookingTotalRupees =
    Math.round(
      lines.reduce((sum, l) => sum + (Number(l.amountRupees) || 0), 0) * 100
    ) / 100 ||
    tiqrPaiseToRupees(
      booking.payment?.payment_breakdown?.ticket_price ??
        booking.ticket?.final_amount ??
        booking.ticket?.amount ??
        booking.payment?.amount ??
        0
    );

  const fallbackEmailEntries = lines.flatMap((line) => {
    if (line.workshopIds.length > 0) {
      const share = Math.round((line.amountRupees / line.workshopIds.length) * 100) / 100;
      return line.workshopIds.map((id) => ({
        internal_id: id,
        title: line.title || id,
        qty: line.qty || 1,
        amount: share,
        dates: line.itemDates,
      }));
    }
    return [
      {
        internal_id: line.meta?.internal_id || 'dhanak-pass',
        title: line.title || 'Dhanak 2027 Pass',
        qty: line.qty || 1,
        amount: line.amountRupees || 0,
        dates: line.itemDates,
      },
    ];
  });

  await sendRegistrationOrderEmailOnce({
    supabase,
    req,
    email,
    bookingUid: parentUid,
    bookingRef:
      booking.participant_identification_id || booking.booking_id || parentUid,
    participantName: details.name,
    passCode: details.unique_code,
    rawItems: addedEntries.length > 0 ? addedEntries : fallbackEmailEntries,
    totalAmountRupees: bookingTotalRupees,
  });

  return { saved: true, bookingUid: parentUid, email, workshopIds: allWorkshopIds };
}

export async function POST(req) {
  try {
    const body = await req.json();
    console.log('[tiqr/webhook] payload', JSON.stringify(body));

    const notifications = extractBookingNotifications(body);
    const supabase = createServerSupabase();

    const results = [];
    for (const notification of notifications) {
      try {
        const result = await processBookingNotification(supabase, notification, req);
        results.push(result);
      } catch (err) {
        console.error('[tiqr/webhook] notification failed', err);
        results.push({ saved: false, reason: 'exception', error: err.message });
      }
    }

    const anySaved = results.some((r) => r.saved);
    const anyErrored = results.some(
      (r) => !r.saved && ['supabase_error', 'exception'].includes(r.reason)
    );

    return NextResponse.json(
      { received: true, saved: anySaved, results },
      { status: anyErrored ? 500 : 200 }
    );
  } catch (err) {
    console.error('[tiqr/webhook]', err);
    return NextResponse.json(
      { received: false, message: err.message },
      { status: 500 }
    );
  }
}
