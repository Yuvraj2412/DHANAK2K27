import { NextResponse } from 'next/server';
import { createServerSupabase } from '../_supabase-server';
import { verifyTiqrBookingConfirmed } from '@/lib/tiqr';
import { sendFoodfestOrderEmail } from '@/lib/orderConfirmationEmail';

/**
 * Client-triggered dual-write after redirect back from TiQR, mirroring
 * save-registration/route.js: re-verifies with TiQR server-side before
 * writing, as a faster/redundant path alongside the webhook.
 */
export async function POST(req) {
  try {
    const body = await req.json();

    const uid = body.tiqr_booking_uid || '';
    if (!uid) {
      return NextResponse.json({ success: false, message: 'Booking UID missing' }, { status: 400 });
    }

    const order = body.order || {};
    const supabase = createServerSupabase();

    // ₹0 orders never went through TIQR (see startFoodfestCheckout) — the
    // "free-" uid prefix is generated client-side, never by TIQR, so real
    // paid orders can never collide with this bypass.
    const isFreeOrder = body.free === true && uid.startsWith('free-') && Number(order.amount) === 0;

    let booking = null;
    if (!isFreeOrder) {
      const { confirmed, status, booking: verifiedBooking } = await verifyTiqrBookingConfirmed(uid);
      if (!confirmed) {
        return NextResponse.json(
          { success: false, message: `Payment not confirmed with TiQR (status: ${status || 'unknown'}).` },
          { status: 402 }
        );
      }
      booking = verifiedBooking;
    }

    const canonicalUid = booking?.uid || uid;
    const row = {
      tiqr_booking_uid: canonicalUid,
      email: (order.email || order.user_email || booking?.email || '').trim().toLowerCase(),
      name: order.name || order.user_name || '',
      phone: order.phone || order.user_phone || '',
      user_id: order.user_id || null,
      items: Array.isArray(order.items) ? order.items : [],
      amount: order.amount ?? booking?.ticket?.amount ?? 0,
      payment_status: 'paid',
      order_status: 'pending',
      updated_at: new Date().toISOString(),
    };

    const { data: existingOrder } = await supabase
      .from('foodfest_orders')
      .select('id, payment_status')
      .eq('tiqr_booking_uid', canonicalUid)
      .maybeSingle();

    let data;
    let error;
    let shouldSendEmail = false;

    if (!existingOrder) {
      const ins = await supabase.from('foodfest_orders').insert([row]).select();
      if (ins.error?.code === '23505') {
        const upd = await supabase
          .from('foodfest_orders')
          .upsert([row], { onConflict: 'tiqr_booking_uid' })
          .select();
        data = upd.data;
        error = upd.error;
      } else {
        data = ins.data;
        error = ins.error;
        if (!error) shouldSendEmail = true;
      }
    } else {
      shouldSendEmail = existingOrder.payment_status !== 'paid';
      const upd = await supabase
        .from('foodfest_orders')
        .upsert([row], { onConflict: 'tiqr_booking_uid' })
        .select();
      data = upd.data;
      error = upd.error;
    }

    if (error) {
      console.error('[save-foodfest-order]', error);
      return NextResponse.json({ success: false, message: error.message }, { status: 500 });
    }

    if (shouldSendEmail) {
      await sendFoodfestOrderEmail({
        supabase,
        req,
        email: row.email,
        bookingUid: canonicalUid,
        participantName: row.name,
        rawItems: row.items,
        totalAmountRupees: Number(row.amount) || 0,
      });
    }

    return NextResponse.json({ success: true, data });
  } catch (err) {
    console.error('[save-foodfest-order]', err);
    return NextResponse.json({ success: false, message: err.message }, { status: 500 });
  }
}
