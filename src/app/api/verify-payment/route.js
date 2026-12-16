import { NextResponse } from 'next/server';
import { verifyTiqrBookingConfirmed } from '@/lib/tiqr';

/**
 * Legacy payment verification endpoint — delegates directly to TiQR booking
 * status verification (`verifyTiqrBookingConfirmed`).
 */
export async function GET(req) {
  try {
    const { searchParams } = new URL(req.url);
    const uid = (
      searchParams.get('uid') ||
      searchParams.get('booking_uid') ||
      searchParams.get('order_id') ||
      ''
    ).trim();

    if (!uid) {
      return NextResponse.json(
        { success: false, message: 'uid query parameter is required.' },
        { status: 400 }
      );
    }

    const {
      confirmed,
      status,
      paymentStatus,
      terminalFailure,
      booking,
      totalAmountRupees,
    } = await verifyTiqrBookingConfirmed(uid);

    return NextResponse.json({
      success: true,
      verified: confirmed,
      confirmed,
      status,
      payment_status: paymentStatus,
      terminal_failure: terminalFailure,
      order_status: confirmed ? 'PAID' : String(status || 'PENDING').toUpperCase(),
      tiqr_booking_uid: booking.uid || uid,
      booking_id: booking.booking_id || booking.participant_identification_id || '',
      email: booking.email || '',
      order_amount: totalAmountRupees,
    });
  } catch (err) {
    console.error('[verify-payment]', err);
    return NextResponse.json(
      {
        success: false,
        verified: false,
        confirmed: false,
        message: err instanceof Error ? err.message : 'TiQR verification failed',
      },
      { status: 500 }
    );
  }
}
