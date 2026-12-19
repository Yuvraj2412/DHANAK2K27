import { NextResponse } from 'next/server';
import { createServerSupabase } from '../../_supabase-server';
import {
  extractTiqrBookingLines,
  getTiqrBookingByUid,
  tiqrPaiseToRupees,
} from '@/lib/tiqr';
import { sendFoodfestOrderEmail } from '@/lib/orderConfirmationEmail';

/**
 * TiQR webhook for Food Fest orders. Unlike registrations (one row per
 * email, merged), every order is its own row — a person can order food
 * many times — so we upsert keyed by tiqr_booking_uid (idempotent against
 * webhook retries) instead of merging by email.
 */
export async function POST(req) {
  try {
    const body = await req.json();
    const meta = body.meta_data || body.metadata || {};

    const bookingUid = meta.booking_uid || meta.bookingUid || '';
    const bookingStatus = String(meta.booking_status || meta.bookingStatus || '').toLowerCase();

    if (!bookingUid) {
      return NextResponse.json({ received: true }, { status: 200 });
    }

    if (bookingStatus !== 'confirmed') {
      return NextResponse.json(
        { received: true, skipped: true, reason: bookingStatus || 'not_confirmed' },
        { status: 200 }
      );
    }

    const booking = await getTiqrBookingByUid(bookingUid);
    const tiqrStatus = String(booking.status || '').toLowerCase();

    if (tiqrStatus !== 'confirmed') {
      return NextResponse.json(
        { received: true, skipped: true, reason: `tiqr_status_${tiqrStatus}` },
        { status: 200 }
      );
    }

    const bookingMeta = booking.meta_data || {};
    const supabase = createServerSupabase();
    const canonicalUid = booking.uid || bookingUid;

    const row = {
      tiqr_booking_uid: canonicalUid,
      email: (booking.email || bookingMeta.email || '').trim().toLowerCase(),
      name: bookingMeta.name || [booking.first_name, booking.last_name].filter(Boolean).join(' ').trim(),
      phone: bookingMeta.phone || booking.phone_number || '',
      user_id: bookingMeta.user_id || null,
      items: [
        {
          stall_id: bookingMeta.stall_id || '',
          item_id: bookingMeta.item_id || '',
          name: bookingMeta.item_name || '',
          qty: booking.ticket?.quantity ?? 1,
          price: booking.ticket?.amount ?? 0,
        },
      ],
      amount: booking.ticket?.amount ?? 0,
      payment_status: 'paid',
      order_status: 'pending',
      updated_at: new Date().toISOString(),
    };

    const { data: existingOrder } = await supabase
      .from('foodfest_orders')
      .select('id, payment_status')
      .eq('tiqr_booking_uid', canonicalUid)
      .maybeSingle();

    let error;
    let shouldSendEmail = false;

    if (!existingOrder) {
      const ins = await supabase.from('foodfest_orders').insert([row]);
      if (ins.error?.code === '23505') {
        const upd = await supabase
          .from('foodfest_orders')
          .update({ payment_status: 'paid', updated_at: row.updated_at })
          .eq('tiqr_booking_uid', canonicalUid);
        error = upd.error;
      } else {
        error = ins.error;
        if (!error) shouldSendEmail = true;
      }
    } else if (existingOrder.payment_status !== 'paid') {
      shouldSendEmail = true;
      const upd = await supabase
        .from('foodfest_orders')
        .upsert([row], { onConflict: 'tiqr_booking_uid' });
      error = upd.error;
    }

    if (error) {
      console.error('[foodfest/webhook] supabase', error);
      return NextResponse.json({ received: false, message: error.message }, { status: 500 });
    }

    if (shouldSendEmail) {
      const bookingLines = extractTiqrBookingLines(booking);
      const emailItems =
        bookingLines.length > 0
          ? bookingLines.map((line) => ({
              stall_id: line.meta?.stall_id || '',
              item_id: line.meta?.item_id || '',
              name: line.meta?.item_name || line.title || 'Food Fest Item',
              qty: line.qty || 1,
              price:
                line.qty > 0
                  ? Math.round((line.amountRupees / line.qty) * 100) / 100
                  : line.amountRupees,
            }))
          : row.items.map((it) => ({
              ...it,
              price: tiqrPaiseToRupees(it.price),
            }));
      const totalRupees = emailItems.reduce(
        (sum, it) => sum + (Number(it.price) || 0) * (it.qty || 1),
        0
      );

      await sendFoodfestOrderEmail({
        supabase,
        req,
        email: row.email,
        bookingUid: canonicalUid,
        participantName: row.name,
        rawItems: emailItems,
        totalAmountRupees: Math.round(totalRupees * 100) / 100,
      });
    }

    return NextResponse.json({ received: true, saved: true }, { status: 200 });
  } catch (err) {
    console.error('[foodfest/webhook]', err);
    return NextResponse.json({ received: false, message: err.message }, { status: 500 });
  }
}
