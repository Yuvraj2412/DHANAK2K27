'use client';

import { Suspense, useMemo, useState, useEffect, useCallback } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { motion } from 'framer-motion';
import {
  AlertTriangle,
  RotateCcw,
  ShoppingCart,
  HelpCircle,
  ShieldAlert,
  CheckCircle2,
  RefreshCw,
} from 'lucide-react';
import { FEST_FULL_NAME, CONTACT_EMAIL } from '@/lib/festConfig';

export default function PaymentFailurePage() {
  return (
    <Suspense fallback={<FailureSkeleton />}>
      <FailureContent />
    </Suspense>
  );
}

function FailureSkeleton() {
  return (
    <div className="min-h-screen bg-[#090B0E] flex items-center justify-center text-white">
      <p className="text-xs font-mono uppercase tracking-widest text-white/60">
        Loading Payment Status…
      </p>
    </div>
  );
}

function FailureContent() {
  const searchParams = useSearchParams();
  const router = useRouter();

  const reasonParam = searchParams.get('reason') || searchParams.get('desc') || '';
  const queryUid =
    searchParams.get('uid') ||
    searchParams.get('booking_uid') ||
    searchParams.get('payment_id') ||
    searchParams.get('order_id') ||
    '';

  const [storedUid, setStoredUid] = useState('');
  const bookingUid = queryUid || storedUid;
  const [reconciling, setReconciling] = useState(false);
  const [reconcileNotice, setReconcileNotice] = useState('');
  const [lateVerified, setLateVerified] = useState(false);

  useEffect(() => {
    if (queryUid || typeof window === 'undefined') return;
    let active = true;
    Promise.resolve().then(() => {
      if (!active) return;
      const stored = window.localStorage.getItem('tiqr_booking_uid') || '';
      if (stored) setStoredUid(stored);
    });
    return () => {
      active = false;
    };
  }, [queryUid]);

  const checkTiqrBookingStatus = useCallback(
    async (silent = false) => {
      if (!bookingUid || lateVerified) return false;
      if (!silent) {
        setReconciling(true);
        setReconcileNotice('Checking booking status directly with TiQR Events…');
      }

      try {
        const res = await fetch(
          `/api/tiqr/verify-booking?uid=${encodeURIComponent(bookingUid)}`
        );
        const data = await res.json().catch(() => ({}));

        if (res.ok && data.success && data.confirmed) {
          setLateVerified(true);
          setReconcileNotice(
            'Payment confirmed by TiQR! Redirecting to issue your pass…'
          );
          if (typeof window !== 'undefined') {
            window.localStorage.setItem('tiqr_booking_uid', bookingUid);
          }
          router.push(
            `/payment-success?uid=${encodeURIComponent(bookingUid)}`
          );
          return true;
        } else if (!silent) {
          setReconcileNotice(
            `TiQR currently reports status: "${data.status || 'unconfirmed'}". If money was debited, wait 1–2 minutes and check again, or contact support with your Booking UID.`
          );
        }
      } catch {
        if (!silent) {
          setReconcileNotice(
            'Could not reach TiQR verification server right now. Please try again shortly.'
          );
        }
      } finally {
        if (!silent) {
          setReconciling(false);
        }
      }
      return false;
    },
    [bookingUid, lateVerified, router]
  );

  // 3-step automatic post-failure/timeout grace polling (3s, 10s, 25s) in case
  // a UPI/bank debit settled just after the 5-minute window or redirect.
  useEffect(() => {
    if (!bookingUid || lateVerified) return;
    let cancelled = false;
    const delays = [3000, 10000, 25000];
    const timers = delays.map((ms) =>
      setTimeout(() => {
        if (!cancelled) {
          checkTiqrBookingStatus(true);
        }
      }, ms)
    );
    return () => {
      cancelled = true;
      timers.forEach(clearTimeout);
    };
  }, [bookingUid, lateVerified, checkTiqrBookingStatus]);

  const friendlyReason = useMemo(() => {
    const r = reasonParam.toLowerCase();
    if (r.includes('cancel')) {
      return 'The payment was cancelled before completion on the TiQR portal.';
    }
    if (r.includes('expire') || r.includes('timeout')) {
      return 'The TiQR payment session expired before confirmation. You can start a fresh payment anytime.';
    }
    if (reasonParam) {
      return reasonParam;
    }
    return 'Your transaction could not be completed on TiQR Events. No registration has been finalised yet.';
  }, [reasonParam]);

  return (
    <div className="min-h-screen bg-[#07080B] text-white flex items-center justify-center px-4 py-24 relative overflow-hidden">
      <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_75%_45%_at_50%_0%,rgba(239,68,68,0.12),transparent_60%)]" />

      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        className="relative z-10 w-full max-w-lg rounded-3xl border border-red-500/25 bg-[#101319]/95 p-6 sm:p-8 text-center shadow-2xl"
      >
        <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-2xl border border-red-500/30 bg-red-500/10">
          {lateVerified ? (
            <CheckCircle2 className="h-8 w-8 text-emerald-400" />
          ) : (
            <AlertTriangle className="h-8 w-8 text-red-400" />
          )}
        </div>

        <p className="text-[10px] font-mono uppercase tracking-[0.25em] text-red-400 mb-2">
          {FEST_FULL_NAME} · TiQR Payment
        </p>
        <h1 className="text-2xl sm:text-3xl font-bold mb-2">
          {lateVerified ? 'Payment Confirmed!' : 'Payment Not Completed'}
        </h1>
        <p className="text-sm text-white/65 leading-relaxed mb-6">
          {friendlyReason}
        </p>

        {/* Reassurance Banner */}
        <div className="rounded-xl border border-white/10 bg-[#0B0D11] p-4 text-left text-xs space-y-2 mb-6">
          <div className="flex items-start gap-2.5 text-white/80">
            <ShieldAlert className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              <span className="font-bold text-white">No money is lost.</span> If
              your bank or UPI app debited the amount, TiQR automatically
              confirms late settlements via webhook—or your bank auto-refunds
              any failed debit within 3 to 5 business days.
            </p>
          </div>

          {reconcileNotice && (
            <div
              className={`mt-2 rounded-lg border px-3 py-2 text-[11px] font-medium ${lateVerified
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                : 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                }`}
            >
              {reconcileNotice}
            </div>
          )}

          {bookingUid && (
            <div className="border-t border-white/10 pt-2.5 mt-2.5 font-mono text-[11px] text-white/50 space-y-1">
              <p className="truncate">
                <span className="text-white/30 uppercase">TiQR Booking UID:</span>{' '}
                {bookingUid}
              </p>
            </div>
          )}
        </div>

        {/* Action Buttons */}
        <div className="space-y-3">
          {bookingUid && !lateVerified && (
            <button
              type="button"
              onClick={() => checkTiqrBookingStatus(false)}
              disabled={reconciling}
              className="w-full flex items-center justify-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 px-4 py-3 text-xs font-bold uppercase tracking-wider text-amber-300 transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${reconciling ? 'animate-spin' : ''}`}
              />
              <span>
                {reconciling
                  ? 'Checking TiQR Server…'
                  : 'Amount Debited? Re-check TiQR Payment Status'}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => router.push('/payment')}
            className="w-full flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-orange-500 to-amber-500 px-6 py-3.5 text-xs sm:text-sm font-bold uppercase tracking-wider text-black hover:brightness-110 active:scale-[0.99] transition-all cursor-pointer shadow-lg shadow-orange-500/20"
          >
            <RotateCcw className="h-4 w-4" />
            <span>Try Payment Again</span>
          </button>

          <div className="grid grid-cols-2 gap-2.5">
            <Link
              href="/cart"
              className="flex items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-[#141820] px-4 py-2.5 text-xs font-semibold text-white/80 hover:text-white hover:border-white/30 transition-colors"
            >
              <ShoppingCart className="h-3.5 w-3.5 text-orange-400" />
              <span>Review Cart</span>
            </Link>

            <Link
              href="/contact-us"
              className="flex items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-[#141820] px-4 py-2.5 text-xs font-semibold text-white/80 hover:text-white hover:border-white/30 transition-colors"
            >
              <HelpCircle className="h-3.5 w-3.5 text-orange-400" />
              <span>Contact Support</span>
            </Link>
          </div>
        </div>

        <p className="mt-6 text-[11px] text-white/40">
          Need immediate assistance? Email us at{' '}
          <span className="text-white/70 font-mono">
            {CONTACT_EMAIL || 'helpdesk.dhanak2027@gmail.com'}
          </span>
        </p>
      </motion.div>
    </div>
  );
}
