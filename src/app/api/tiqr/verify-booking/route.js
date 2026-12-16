import { NextResponse } from 'next/server';
import { verifyTiqrBookingConfirmed } from '@/lib/tiqr';

export async function GET(req) {
  try {
    const { searchParams } = new URL(req.url);
    const uid = (
      searchParams.get('uid') ||
      searchParams.get('booking_uid') ||
      ''
    ).trim();

    if (!uid) {
      return NextResponse.json(
        { success: false, message: 'uid query parameter required' },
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
      confirmed,
      status,
      payment_status: paymentStatus,
      terminal_failure: terminalFailure,
      email: booking.email || '',
      booking_id: booking.booking_id || booking.participant_identification_id || '',
      tiqr_booking_id: String(booking.id || ''),
      created_at: booking.created_at || null,
      amount: totalAmountRupees,
    });
  } catch (err) {
    console.error('[tiqr/verify-booking]', err);
    return NextResponse.json(
      {
        success: false,
        confirmed: false,
        message: err instanceof Error ? err.message : 'TiQR verification failed',
      },
      { status: 500 }
    );
  }
}
