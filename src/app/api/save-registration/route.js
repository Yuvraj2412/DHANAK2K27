import { NextResponse } from 'next/server';
import { createServerSupabase } from '../_supabase-server';
import { verifyTiqrBookingConfirmed } from '@/lib/tiqr';
import { getRegistrationCnsId } from '@/lib/guestCns';
import { findAuthUserIdByEmail } from '@/lib/registrationLookup';
import { persistCheckoutTeams } from '@/lib/eventTeams';
import { sendRegistrationOrderEmailOnce } from '@/lib/orderConfirmationEmail';

function isBookingAlreadyRecorded(existingItemsPaid, uidsToCheck, itemId = null) {
  const uidSet = new Set(uidsToCheck.filter(Boolean));
  if (uidSet.size === 0) return false;
  return existingItemsPaid.some((entry) => {
    if (!entry) return false;
    const bUid = String(entry.booking_uid || '');
    const tUid = String(entry.tiqr_booking_uid || '');
    for (const uid of uidSet) {
      if (tUid === uid || bUid === uid) {
        if (!itemId || !entry.internal_id || entry.internal_id === itemId) return true;
      }
      if (itemId && bUid === `${uid}:${itemId}`) return true;
      if (!itemId && bUid.startsWith(`${uid}:`)) return true;
    }
    return false;
  });
}

export async function POST(req) {
  try {
    const body = await req.json();

    if (body.stage === 'pre_payment') {
      return NextResponse.json({
        success: true,
        skipped: true,
        message: 'Pre-payment records are not stored. Complete payment first.',
      });
    }

    const clientDetails = body.details || {};
    const tiqr_booking_uid = String(
      body.tiqr_booking_uid || clientDetails.tiqr_booking_uid || ''
    ).trim();

    if (!tiqr_booking_uid) {
      return NextResponse.json(
        {
          success: false,
          message: 'TiQR booking UID is required to confirm registration.',
        },
        { status: 400 }
      );
    }

    // Verify directly with TiQR and extract parent + child_bookings lines
    const {
      confirmed,
      status,
      booking,
      lines,
      totalAmountRupees,
    } = await verifyTiqrBookingConfirmed(tiqr_booking_uid);

    if (!confirmed) {
      return NextResponse.json(
        {
          success: false,
          message: `Payment not confirmed with TiQR (status: ${status || 'unknown'}). Registration was not saved.`,
        },
        { status: 402 }
      );
    }

    // Recover email, attendee details, workshop IDs, items, and team rosters from
    // TiQR's authoritative booking metadata when client localStorage was cleared
    // (e.g. mobile UPI app redirect opening in a different browser/WebView).
    const parentMeta = booking?.meta_data && typeof booking.meta_data === 'object'
      ? booking.meta_data
      : {};
    const email = String(
      body.email ||
      clientDetails.email ||
      booking?.email ||
      parentMeta.email ||
      ''
    )
      .trim()
      .toLowerCase();

    if (!email) {
      return NextResponse.json(
        { success: false, message: 'Email missing' },
        { status: 400 }
      );
    }

    const user_id =
      body.user_id ||
      clientDetails.userId ||
      clientDetails.user_id ||
      parentMeta.user_id ||
      null;

    const tiqr_booking_id = String(
      body.tiqr_booking_id || clientDetails.tiqr_booking_id || booking?.id || ''
    ).trim();

    const tiqr_participant_identification_id = String(
      body.tiqr_participant_identification_id ||
      clientDetails.tiqr_participant_identification_id ||
      booking?.participant_identification_id ||
      booking?.booking_id ||
      ''
    ).trim();

    const payment_id = String(
      body.payment_id || booking?.uid || tiqr_booking_uid
    ).trim();
    const order_id = String(
      body.order_id || booking?.booking_id || ''
    ).trim();

    const allLineUids = [
      tiqr_booking_uid,
      booking?.uid,
      ...lines.map((l) => l.uid),
    ].filter(Boolean);

    // Combine client-reported workshop IDs with TiQR server metadata across all lines
    const clientWorkshopIds = Array.isArray(body.workshop_ids)
      ? body.workshop_ids
      : String(body.workshop_ids || '')
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean);
    const tiqrWorkshopIds = lines.flatMap((l) => l.workshopIds);
    const incomingIds = [...new Set([...clientWorkshopIds, ...tiqrWorkshopIds])];

    // Reconstruct attendee details from TiQR metadata if client details were lost
    const recoveredName =
      parentMeta.name ||
      [booking?.first_name, booking?.last_name].filter(Boolean).join(' ').trim();
    const registrationDetails = {
      name: recoveredName || '',
      phone: parentMeta.phone || booking?.phone_number || '',
      college: parentMeta.college || '',
      college_id: parentMeta.college_id || '',
      aadhaar_number: parentMeta.aadhaar_number || '',
      city: parentMeta.city || '',
      gender: parentMeta.gender || '',
      unique_code: parentMeta.unique_code || '',
      ...clientDetails,
      payment_method: clientDetails.payment_method || 'TiQR',
      tiqr_booking_uid: booking?.uid || tiqr_booking_uid,
    };

    if (tiqr_booking_id) {
      registrationDetails.tiqr_booking_id = tiqr_booking_id;
    }
    if (tiqr_participant_identification_id) {
      registrationDetails.tiqr_participant_identification_id =
        tiqr_participant_identification_id;
    }

    const supabase = createServerSupabase();

    const { data: existingUser } = await supabase
      .from('registrations')
      .select('*')
      .eq('email', email)
      .maybeSingle();

    const finalUserId =
      user_id ||
      existingUser?.user_id ||
      (await findAuthUserIdByEmail(supabase, email));

    const existingIds = Array.isArray(existingUser?.workshop_ids)
      ? existingUser.workshop_ids
      : [];
    const finalWorkshopIds = [...new Set([...existingIds, ...incomingIds])];

    // Prefer client cart breakdown if present; otherwise synthesize from TiQR lines
    const clientItems = Array.isArray(body.items) ? body.items : [];
    const incomingItems =
      clientItems.length > 0
        ? clientItems
        : lines.flatMap((line) => {
          const ids = line.workshopIds.length > 0 ? line.workshopIds : [line.meta.internal_id].filter(Boolean);
          const share = ids.length > 0 ? line.amountRupees / ids.length : line.amountRupees;
          return ids.map((id) => ({
            id,
            title: line.title || id,
            qty: line.qty || 1,
            unitPrice: line.qty > 0 ? Math.round((share / line.qty) * 100) / 100 : share,
            dates: line.itemDates,
            lineUid: line.uid,
          }));
        });

    const existingItemsPaid = Array.isArray(existingUser?.details?.items_paid)
      ? existingUser.details.items_paid
      : [];

    // Deduplicate against BOTH webhook entries (`uid` or `tiqr_booking_uid`) and
    // prior client retries (`uid:itemId`) so concurrent webhook + redirect never
    // duplicate items or double-count `amount`.
    const newItems = incomingItems.filter(
      (item) =>
        !isBookingAlreadyRecorded(
          existingItemsPaid,
          [...allLineUids, item.lineUid, payment_id],
          item.id
        )
    );

    // Authoritative total in INR rupees (never raw TiQR paise)
    const verifiedTotalRupees =
      totalAmountRupees > 0 ? totalAmountRupees : Number(body.amount ?? 0) || 0;

    const itemsWithKnownPrice = newItems.filter((i) => i.unitPrice != null);
    const itemsWithoutPrice = newItems.filter((i) => i.unitPrice == null);
    const knownTotal = itemsWithKnownPrice.reduce(
      (sum, i) => sum + Number(i.unitPrice) * (Number(i.qty) || 1),
      0
    );
    const remainder = Math.max(0, verifiedTotalRupees - knownTotal);
    const perUnknownShare = itemsWithoutPrice.length
      ? Math.round((remainder / itemsWithoutPrice.length) * 100) / 100
      : 0;

    const DAY_TRACKED_IDS = new Set([
      'breakfast',
      'lunch',
      'dinner',
      'accommodation',
    ]);
    const newItemsPaid = newItems.map((item) => {
      const qty = Number(item.qty) || 1;
      const itemAmount =
        item.unitPrice != null
          ? Math.round(Number(item.unitPrice) * qty * 100) / 100
          : perUnknownShare;
      const dates = Array.isArray(item.dates) ? item.dates : [];
      const lineUid = item.lineUid || payment_id;
      return {
        internal_id: item.id,
        title: item.title || item.id,
        booking_uid: `${lineUid}:${item.id}`,
        tiqr_booking_uid: lineUid,
        qty,
        amount: itemAmount,
        dates,
        needs_day_selection:
          DAY_TRACKED_IDS.has(item.id) && dates.length === 0 && qty > 0,
        recorded_at: new Date().toISOString(),
      };
    });

    const alreadyRecordedAny =
      isBookingAlreadyRecorded(existingItemsPaid, allLineUids) ||
      Boolean(
        existingUser?.payment_id && allLineUids.includes(existingUser.payment_id)
      );

    const addedAmount = newItemsPaid.reduce((sum, i) => sum + (Number(i.amount) || 0), 0);
    const finalAmount =
      Math.round(
        ((Number(existingUser?.amount) || 0) +
          (incomingItems.length > 0
            ? addedAmount
            : alreadyRecordedAny
              ? 0
              : verifiedTotalRupees)) *
        100
      ) / 100;

    if (newItemsPaid.length > 0) {
      registrationDetails.items_paid = [...existingItemsPaid, ...newItemsPaid];
    } else if (existingItemsPaid.length > 0 && !registrationDetails.items_paid) {
      registrationDetails.items_paid = existingItemsPaid;
    }

    registrationDetails.unique_code = await getRegistrationCnsId(supabase, {
      userId: finalUserId,
      existingCode:
        existingUser?.details?.unique_code || registrationDetails.unique_code,
    });

    if (Array.isArray(existingUser?.details?.order_emails_sent)) {
      registrationDetails.order_emails_sent =
        existingUser.details.order_emails_sent;
    }

    const row = {
      email,
      user_id: finalUserId,
      workshop_ids: finalWorkshopIds,
      details: registrationDetails,
      payment_id,
      order_id,
      amount: finalAmount,
      status: 'confirmed',
      payment_status: 'paid',
      updated_at: new Date().toISOString(),
    };

    const { data, error } = await supabase
      .from('registrations')
      .upsert([row], { onConflict: 'email' })
      .select();

    if (error) {
      console.error('[save-registration] Supabase upsert error:', error);
      return NextResponse.json(
        {
          success: false,
          message: error.message || 'Failed to save registration',
        },
        { status: 500 }
      );
    }

    // Build team roster map from client `body.teams`, falling back to any
    // `team_member_codes` stored inside TiQR booking metadata (covers cleared localStorage).
    let teamsToPersist = body.teams && typeof body.teams === 'object' ? body.teams : null;
    if (!teamsToPersist) {
      const recoveredTeams = {};
      for (const line of lines) {
        if (line.teamMemberCodes.length > 0 && line.workshopIds.length > 0) {
          for (const evId of line.workshopIds) {
            recoveredTeams[evId] = {
              leaderCode: registrationDetails.unique_code || '',
              memberCodes: line.teamMemberCodes,
            };
          }
        }
      }
      if (Object.keys(recoveredTeams).length > 0) {
        teamsToPersist = recoveredTeams;
      }
    }

    if (teamsToPersist) {
      try {
        await persistCheckoutTeams(supabase, {
          teams: teamsToPersist,
          leaderUserId: finalUserId,
          fallbackLeaderCode: registrationDetails.unique_code || '',
          req,
        });
      } catch (teamErr) {
        console.warn('[save-registration] event_teams sync warning:', teamErr.message);
      }
    }

    const canonicalBookingUid = String(
      booking?.uid || tiqr_booking_uid || payment_id || ''
    ).trim();
    const fallbackIncomingItems = incomingItems.map((item) => {
      const qty = Number(item.qty) || 1;
      const itemAmount =
        item.unitPrice != null
          ? Math.round(Number(item.unitPrice) * qty * 100) / 100
          : perUnknownShare;
      return {
        internal_id: item.id,
        id: item.id,
        title: item.title || item.id,
        qty,
        amount: itemAmount,
        dates: Array.isArray(item.dates) ? item.dates : [],
      };
    });

    const fallbackIdItems = incomingIds.map((id) => ({
      internal_id: id,
      id,
      title: id,
      qty: 1,
      amount: incomingIds.length > 0 ? Math.round((verifiedTotalRupees / incomingIds.length) * 100) / 100 : verifiedTotalRupees,
      dates: [],
    }));

    const fallbackLineItems = lines.map((line) => ({
      internal_id: line.workshopIds[0] || line.meta?.internal_id || 'dhanak-pass',
      id: line.workshopIds[0] || line.meta?.internal_id || 'dhanak-pass',
      title: line.title || 'Dhanak 2027 Pass',
      qty: line.qty || 1,
      amount: line.amountRupees || 0,
      dates: line.itemDates || [],
    }));

    const emailItems =
      newItemsPaid.length > 0
        ? newItemsPaid
        : fallbackIncomingItems.length > 0
          ? fallbackIncomingItems
          : fallbackIdItems.length > 0
            ? fallbackIdItems
            : fallbackLineItems;

    await sendRegistrationOrderEmailOnce({
      supabase,
      req,
      email,
      bookingUid: canonicalBookingUid,
      bookingRef:
        tiqr_participant_identification_id || order_id || canonicalBookingUid,
      participantName: registrationDetails.name,
      passCode: registrationDetails.unique_code,
      rawItems: emailItems,
      totalAmountRupees: verifiedTotalRupees,
    });

    return NextResponse.json({ success: true, data });
  } catch (err) {
    console.error('[save-registration]', err);
    return NextResponse.json(
      {
        success: false,
        message: err instanceof Error ? err.message : 'Internal server error',
      },
      { status: 500 }
    );
  }
}
