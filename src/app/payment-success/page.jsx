'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { motion } from 'framer-motion';
import { useCart } from '../context/CartContext';
import { CHECKOUT_STORAGE_KEYS } from '@/lib/checkout';
import { calculateCartPricing } from '@/lib/workshopCombos';
import { isTestItemId } from '@/lib/testingItems';

// TiQR often still reports the booking as `pending_payment` for several seconds
// after the gateway redirects back, so poll instead of giving up on check #1.
const VERIFY_ATTEMPTS = 20;
const VERIFY_INTERVAL_MS = 3000;
const TERMINAL_FAILURE_STATUSES = [
  'failed',
  'payment_failed',
  'cancelled',
  'canceled',
  'expired',
  'rejected',
  'abandoned',
  'refunded',
];

async function verifyBooking(uid, onAttempt) {
  let last = { status: 'unknown' };
  for (let attempt = 1; attempt <= VERIFY_ATTEMPTS; attempt += 1) {
    onAttempt?.(attempt);
    try {
      const params = new URLSearchParams({ uid });
      const res = await fetch(`/api/tiqr/verify-booking?${params.toString()}`);
      const data = await res.json();
      if (data.success && data.confirmed) return data;
      last = data;
      if (
        data.terminal_failure ||
        TERMINAL_FAILURE_STATUSES.includes(data.status) ||
        TERMINAL_FAILURE_STATUSES.includes(data.payment_status)
      ) {
        return data;
      }
    } catch {
      // Transient network/5xx — keep polling.
    }
    if (attempt < VERIFY_ATTEMPTS) {
      await new Promise((resolve) => setTimeout(resolve, VERIFY_INTERVAL_MS));
    }
  }
  return last;
}

export default function PaymentSuccessPage() {
  return (
    <Suspense fallback={null}>
      <PaymentSuccessContent />
    </Suspense>
  );
}

function PaymentSuccessContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { refreshRegistered, removeItemsById } = useCart();
  const [status, setStatus] = useState('verifying'); // verifying | success | failed
  const [message, setMessage] = useState('Confirming your payment with TiQR…');
  const [attemptNum, setAttemptNum] = useState(0);
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    if (status !== 'success') return;
    const timer = setTimeout(() => router.push('/profile'), 1400);
    return () => clearTimeout(timer);
  }, [status, router]);

  const runVerification = useCallback(async () => {
    const uid =
      searchParams.get('uid') ||
      searchParams.get('booking_uid') ||
      searchParams.get('booking_id') ||
      window.localStorage.getItem('tiqr_booking_uid') ||
      '';

    if (!uid) {
      setStatus('failed');
      setMessage(
        'No TiQR booking reference was found. If your payment went through, check your email or Profile page — our webhook syncs confirmed passes automatically.'
      );
      return;
    }

    setStatus('verifying');
    setMessage('Confirming your payment with TiQR…');

    try {
      const verifyData = await verifyBooking(uid, (n) => setAttemptNum(n));

      if (!verifyData.success || !verifyData.confirmed) {
        const isTerminal =
          verifyData.terminal_failure ||
          TERMINAL_FAILURE_STATUSES.includes(verifyData.status) ||
          TERMINAL_FAILURE_STATUSES.includes(verifyData.payment_status);

        if (isTerminal) {
          const failParams = new URLSearchParams({
            uid,
            reason: `Payment status: ${verifyData.status || verifyData.payment_status || 'failed'}`,
          });
          router.push(`/payment-failure?${failParams.toString()}`);
          return;
        }
        setStatus('failed');
        setMessage(
          'Your payment is still marked pending by TiQR/bank. Do NOT pay again yet — click "Re-check Status Now" in a few seconds, or check your Profile once your bank confirms.'
        );
        return;
      }

      const email =
        window.localStorage.getItem('registration_email') ||
        verifyData.email ||
        '';
      const rawWorkshops =
        window.localStorage.getItem('selected_workshops') || '[]';
      let workshopIds = [];
      try {
        const parsed = JSON.parse(rawWorkshops);
        workshopIds = Array.isArray(parsed)
          ? parsed
          : String(parsed)
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean);
      } catch {
        workshopIds = rawWorkshops
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
      }

      let itemsMeta = [];
      try {
        itemsMeta = JSON.parse(
          window.localStorage.getItem('selected_workshops_meta') || '[]'
        );
        if (!Array.isArray(itemsMeta)) itemsMeta = [];
      } catch {
        itemsMeta = [];
      }

      let details = {};
      try {
        details = JSON.parse(
          window.localStorage.getItem('registration_details') || '{}'
        );
      } catch {
        details = {};
      }

      let draftTeams = null;
      try {
        draftTeams = JSON.parse(
          window.localStorage.getItem('dhanak_draft_teams') || 'null'
        );
      } catch {
        draftTeams = null;
      }

      const computedAmount =
        typeof verifyData.amount === 'number' && verifyData.amount > 0
          ? verifyData.amount
          : calculateCartPricing(itemsMeta).finalTotal;

      const saveRes = await fetch('/api/save-registration', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email,
          workshop_ids: workshopIds,
          items: itemsMeta,
          details,
          teams: draftTeams,
          tiqr_booking_uid: uid,
          tiqr_booking_id: verifyData.tiqr_booking_id || '',
          tiqr_participant_identification_id: verifyData.booking_id || '',
          payment_id: uid,
          order_id: verifyData.booking_id || uid,
          amount: computedAmount,
        }),
      });
      const saveData = await saveRes.json().catch(() => ({}));
      if (!saveRes.ok || !saveData.success) {
        // Keep the checkout data so retrying this page can complete the save.
        throw new Error(
          saveData.message ||
            'Your payment went through, but we could not save your registration yet. Please click "Re-check Status Now".'
        );
      }

      const regData = {
        email,
        workshop_ids: workshopIds,
        details: {
          ...details,
          items_paid: itemsMeta.map((i) => ({
            internal_id: i.id,
            title: i.title,
            qty: i.qty || 1,
            unitPrice: i.unitPrice,
            booking_uid: `${uid}:${i.id}`,
            tiqr_booking_uid: uid,
          })),
        },
        payment_id: uid,
        order_id: verifyData.booking_id || uid,
        amount: computedAmount || 0,
        status: 'confirmed',
        payment_status: 'paid',
        created_at: new Date().toISOString(),
      };
      window.localStorage.setItem('dhanak_registrations', JSON.stringify(regData));

      try {
        const foodOrderRaw = window.localStorage.getItem('foodfest_pending_order');
        if (foodOrderRaw) {
          const foodOrder = JSON.parse(foodOrderRaw);
          await fetch('/api/save-foodfest-order', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ tiqr_booking_uid: uid, order: foodOrder }),
          });
          window.localStorage.removeItem('foodfest_pending_order');
        }
      } catch {
        // ignore
      }

      // Single-use — clear only once the save has succeeded so a failed save can retry.
      CHECKOUT_STORAGE_KEYS.forEach((key) => window.localStorage.removeItem(key));
      const paidTestIds = itemsMeta
        .map((i) => i?.id)
        .filter((id) => isTestItemId(id));
      if (paidTestIds.length > 0) {
        removeItemsById(paidTestIds);
      }
      refreshRegistered();
      setStatus('success');
      setMessage('Your registration is confirmed.');
    } catch (err) {
      setStatus('failed');
      setMessage(
        err instanceof Error
          ? err.message
          : 'Something went wrong confirming your payment.'
      );
    }
  }, [searchParams, router, refreshRegistered, removeItemsById]);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) runVerification();
    });
    return () => {
      active = false;
    };
  }, [runVerification, retryCount]);

  if (status === 'success') {
    return (
      <div className="relative min-h-[calc(100dvh-12rem)] bg-[#030508] text-white overflow-hidden flex items-center justify-center">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_80%_50%_at_50%_-20%,rgba(255,69,0,0.12),transparent_55%)]" />
        <motion.div
          initial={{ scale: 0.6, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ type: 'spring', stiffness: 200, damping: 16 }}
          className="relative z-10 flex h-28 w-28 items-center justify-center"
        >
          <svg viewBox="0 0 64 64" className="h-28 w-28">
            <motion.circle
              cx="32"
              cy="32"
              r="28"
              fill="none"
              stroke="#FF6B00"
              strokeWidth="3"
              initial={{ pathLength: 0 }}
              animate={{ pathLength: 1 }}
              transition={{ duration: 0.6, ease: 'easeOut' }}
            />
            <motion.path
              d="M20 33.5L28 41.5L44 24.5"
              fill="none"
              stroke="#FF6B00"
              strokeWidth="4"
              strokeLinecap="round"
              strokeLinejoin="round"
              initial={{ pathLength: 0 }}
              animate={{ pathLength: 1 }}
              transition={{ duration: 0.4, ease: 'easeOut', delay: 0.5 }}
            />
          </svg>
        </motion.div>
      </div>
    );
  }

  return (
    <div className="relative min-h-[calc(100dvh-12rem)] bg-[#030508] text-white overflow-hidden flex items-center justify-center">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_80%_50%_at_50%_-20%,rgba(255,69,0,0.12),transparent_55%)]" />
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        className="relative z-10 max-w-md px-6 text-center"
      >
        <p className="font-mono text-[10px] uppercase tracking-[0.45em] text-orange-400/90 mb-4">
          Dhanak 2027
        </p>
        <h1 className="font-syncopate text-3xl md:text-4xl font-bold uppercase tracking-tighter mb-4">
          {status === 'failed' ? 'Payment Pending' : 'Verifying…'}
        </h1>
        <p className="text-white/65 text-sm leading-relaxed mb-4">{message}</p>
        {status === 'verifying' && attemptNum > 1 && (
          <p className="text-[11px] font-mono text-white/40 mb-6">
            Polling TiQR confirmation ({attemptNum}/{VERIFY_ATTEMPTS})…
          </p>
        )}
        <div className="flex flex-col sm:flex-row items-center justify-center gap-3 mt-4">
          {status === 'failed' && (
            <button
              type="button"
              onClick={() => setRetryCount((c) => c + 1)}
              className="inline-flex items-center gap-2 rounded-full border border-amber-500/40 bg-amber-500/15 px-6 py-3 text-[10px] font-black uppercase tracking-[0.2em] text-amber-300 hover:bg-amber-500/25 transition-colors cursor-pointer"
            >
              Re-check Status Now
            </button>
          )}
          <Link
            href="/profile"
            className="inline-flex items-center gap-2 rounded-full bg-gradient-to-r from-orange-500 to-amber-500 px-6 py-3 text-[10px] font-black uppercase tracking-[0.2em] text-black hover:bg-white transition-colors"
          >
            Go to Profile →
          </Link>
        </div>
      </motion.div>
    </div>
  );
}
