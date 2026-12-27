'use client';

import {
  Suspense,
  useEffect,
  useState,
  useMemo,
  useCallback,
  useRef,
} from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Lock,
  CreditCard,
  Building2,
  Smartphone,
  QrCode,
  ArrowLeft,
  AlertCircle,
  ExternalLink,
  RefreshCw,
  Clock,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import useProfile from '../hooks/useProfile';
import {
  isProfileComplete,
  promptProfileCompletion,
} from '@/lib/profileCompletion';
import {
  PAYMENT_WINDOW_MS,
  saveCheckoutSessionToStorage,
  startTiqrCheckout,
} from '@/lib/checkout';
import { calculateCartPricing } from '@/lib/workshopCombos';
import TeamRosterBuilder from '../components/TeamRosterBuilder';

function formatCountdown(ms) {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatINR(amount) {
  const n = Number(amount) || 0;
  return `₹${n.toLocaleString('en-IN', {
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

export default function PaymentGatewayPage() {
  return (
    <Suspense fallback={<PaymentSkeleton />}>
      <TiqrCheckoutReviewPage />
    </Suspense>
  );
}

function PaymentSkeleton() {
  return (
    <div className="min-h-screen bg-[#0C0A09] flex items-center justify-center text-white">
      <p className="text-sm text-white/80">Loading checkout…</p>
    </div>
  );
}

function TiqrCheckoutReviewPage() {
  const router = useRouter();
  const { user } = useAuth();
  const { items, registeredIds } = useCart();
  const { profile } = useProfile();

  const [mounted, setMounted] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [processStep, setProcessStep] = useState('');
  const [errorBanner, setErrorBanner] = useState(null);
  const [teamState, setTeamState] = useState({
    teams: {},
    isAllTeamsValid: true,
  });

  // Tracks any in-flight TiQR booking from this browser session so pressing Back
  // or letting the 5-minute window expire can NEVER cause a double-charge.
  const [pendingBooking, setPendingBooking] = useState({
    uid: '',
    createdAt: 0,
    paymentUrl: '',
  });
  const [remainingMs, setRemainingMs] = useState(0);
  const [checkingPending, setCheckingPending] = useState(false);
  const [pendingNotice, setPendingNotice] = useState('');

  const submittingRef = useRef(false);
  const expiryReconciledRef = useRef(false);

  const [fallbackSession, setFallbackSession] = useState({
    items: [],
    details: {},
    email: '',
    teams: null,
  });

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (!active) return;
      try {
        const meta = JSON.parse(
          window.localStorage.getItem('selected_workshops_meta') || '[]'
        );
        const det = JSON.parse(
          window.localStorage.getItem('registration_details') || '{}'
        );
        const email = window.localStorage.getItem('registration_email') || '';
        const storedTeams = JSON.parse(
          window.localStorage.getItem('dhanak_draft_teams') || 'null'
        );
        const storedUid = window.localStorage.getItem('tiqr_booking_uid') || '';
        const storedCreatedAt =
          Number(window.localStorage.getItem('tiqr_booking_created_at')) || 0;
        const storedPayUrl =
          window.localStorage.getItem('tiqr_booking_payment_url') || '';

        setFallbackSession({
          items: Array.isArray(meta) ? meta : [],
          details: det && typeof det === 'object' ? det : {},
          email,
          teams: storedTeams,
        });

        if (storedUid) {
          setPendingBooking({
            uid: storedUid,
            createdAt: storedCreatedAt,
            paymentUrl: storedPayUrl,
          });
          if (storedCreatedAt > 0) {
            setRemainingMs(
              Math.max(0, storedCreatedAt + PAYMENT_WINDOW_MS - Date.now())
            );
          }
        }
      } catch {
        // ignore storage errors
      }
      setMounted(true);
    });
    return () => {
      active = false;
    };
  }, []);

  // Reconciles an existing pending TiQR booking directly with TiQR servers.
  const verifyPendingBooking = useCallback(
    async (uid, { silent = false } = {}) => {
      const cleanUid = String(uid || '').trim();
      if (!cleanUid) return { confirmed: false };
      if (!silent) {
        setCheckingPending(true);
        setPendingNotice('Checking previous booking status with TiQR…');
      }
      try {
        const res = await fetch(
          `/api/tiqr/verify-booking?uid=${encodeURIComponent(cleanUid)}`
        );
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.success && data.confirmed) {
          setPendingNotice(
            'Payment confirmed by TiQR! Redirecting to issue your pass…'
          );
          router.push(`/payment-success?uid=${encodeURIComponent(cleanUid)}`);
          return { confirmed: true, data };
        }
        if (data.terminal_failure) {
          window.localStorage.removeItem('tiqr_booking_uid');
          window.localStorage.removeItem('tiqr_booking_created_at');
          window.localStorage.removeItem('tiqr_booking_payment_url');
          setPendingBooking({ uid: '', createdAt: 0, paymentUrl: '' });
          if (!silent) {
            setPendingNotice(
              `Previous TiQR session ended (${data.status || data.payment_status || 'failed'}). You can safely start a fresh payment.`
            );
          }
          return { confirmed: false, terminalFailure: true, data };
        }
        if (!silent) {
          setPendingNotice(
            `TiQR currently reports "${data.status || 'pending_payment'}". If you just approved UPI, wait 10–15 seconds and check again.`
          );
        }
        return { confirmed: false, data };
      } catch {
        if (!silent) {
          setPendingNotice(
            'Could not reach TiQR right now to verify your previous booking. Please try again.'
          );
        }
        return { confirmed: false, error: true };
      } finally {
        if (!silent) setCheckingPending(false);
      }
    },
    [router]
  );

  // Live 5-minute countdown for an existing pending TiQR booking + automatic
  // boundary check right when the 5:00 timer hits 00:00.
  useEffect(() => {
    if (!pendingBooking.uid || !pendingBooking.createdAt) return;
    expiryReconciledRef.current = false;

    const tick = () => {
      const left = Math.max(
        0,
        pendingBooking.createdAt + PAYMENT_WINDOW_MS - Date.now()
      );
      setRemainingMs(left);
      if (left === 0 && !expiryReconciledRef.current) {
        expiryReconciledRef.current = true;
        verifyPendingBooking(pendingBooking.uid, { silent: true });
      }
    };

    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [pendingBooking.uid, pendingBooking.createdAt, verifyPendingBooking]);

  const displayItems = useMemo(() => {
    if (items && items.length > 0) return items;
    return fallbackSession.items || [];
  }, [items, fallbackSession.items]);

  const pricing = useMemo(
    () => calculateCartPricing(displayItems),
    [displayItems]
  );

  const normalizedDisplayItems = pricing.normalizedItems;
  const totalAmount = pricing.finalTotal;

  // Guard against paying again for an item already confirmed on this account
  const alreadyOwnedItems = useMemo(() => {
    if (!registeredIds || registeredIds.size === 0) return [];
    return normalizedDisplayItems.filter((item) => registeredIds.has(item.id));
  }, [normalizedDisplayItems, registeredIds]);

  const attendeeDetails = useMemo(
    () => ({
      name: profile?.name || fallbackSession.details?.name || '',
      email:
        user?.email ||
        fallbackSession.details?.email ||
        fallbackSession.email ||
        '',
      phone: profile?.phone || fallbackSession.details?.phone || '',
      college: profile?.college || fallbackSession.details?.college || '',
      college_id:
        profile?.college_id || fallbackSession.details?.college_id || '',
      aadhaar_number:
        profile?.aadhaar_number ||
        fallbackSession.details?.aadhaar_number ||
        '',
      city: profile?.city || fallbackSession.details?.city || '',
      gender: profile?.gender || fallbackSession.details?.gender || '',
      userId: user?.id || fallbackSession.details?.userId || '',
      unique_code:
        profile?.unique_code || fallbackSession.details?.unique_code || '',
    }),
    [profile, user, fallbackSession]
  );

  const activeTeams = useMemo(() => {
    if (teamState.teams && Object.keys(teamState.teams).length > 0) {
      return teamState.teams;
    }
    return fallbackSession.teams || null;
  }, [teamState.teams, fallbackSession.teams]);

  const handleProceedToTiqr = useCallback(async () => {
    if (submittingRef.current) return;
    setErrorBanner(null);

    if (normalizedDisplayItems.length === 0) {
      setErrorBanner('Your cart is empty. Add items before proceeding.');
      return;
    }

    if (alreadyOwnedItems.length > 0) {
      setErrorBanner(
        `You are already registered for: ${alreadyOwnedItems.map((i) => i.title || i.id).join(', ')}. Please remove already-owned items from your cart before paying.`
      );
      return;
    }

    if (profile && !isProfileComplete(profile)) {
      promptProfileCompletion(router, '/payment');
      return;
    }

    if (
      !attendeeDetails.name ||
      !attendeeDetails.email ||
      !attendeeDetails.phone
    ) {
      setErrorBanner(
        'Attendee name, email, and phone number are required before launching TiQR Checkout.'
      );
      return;
    }

    if (!teamState.isAllTeamsValid) {
      setErrorBanner(
        'Please complete your team roster or confirm proceeding with an incomplete team.'
      );
      return;
    }

    submittingRef.current = true;
    setProcessing(true);

    try {
      // Double-payment boundary guard: if a previous TiQR booking exists in
      // localStorage (e.g. user pressed Back or paid right at the 5-minute mark),
      // check TiQR first before creating a brand-new booking!
      if (pendingBooking.uid) {
        setProcessStep('Checking previous payment…');
        const check = await verifyPendingBooking(pendingBooking.uid, {
          silent: true,
        });
        if (check.confirmed) {
          return;
        }
      }

      setProcessStep('Preparing secure checkout…');
      saveCheckoutSessionToStorage(
        normalizedDisplayItems,
        attendeeDetails,
        activeTeams
      );
      await startTiqrCheckout(
        normalizedDisplayItems,
        attendeeDetails,
        activeTeams
      );
    } catch (err) {
      console.warn('[TiQR Checkout] Error:', err?.message || err);
      setErrorBanner(
        err instanceof Error
          ? err.message
          : 'Unable to initiate TiQR checkout. Please try again.'
      );
      submittingRef.current = false;
      setProcessing(false);
      setProcessStep('');
    }
  }, [
    normalizedDisplayItems,
    alreadyOwnedItems,
    profile,
    router,
    attendeeDetails,
    teamState.isAllTeamsValid,
    pendingBooking.uid,
    verifyPendingBooking,
    activeTeams,
  ]);

  if (!mounted) {
    return <PaymentSkeleton />;
  }

  const hasPendingSession = Boolean(pendingBooking.uid);
  const isSessionExpired =
    hasPendingSession && pendingBooking.createdAt > 0 && remainingMs === 0;

  const ctaDisabled =
    processing || !teamState.isAllTeamsValid || alreadyOwnedItems.length > 0;

  const billDate = new Date().toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });

  return (
    <div className="min-h-screen bg-[#0C0A09] text-white pt-28 sm:pt-36 pb-24 px-4 sm:px-6">
      <div className="mx-auto max-w-3xl">
        <Link
          href="/cart"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-white/85 hover:text-orange-400 transition-colors"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to cart
        </Link>

        {/* Pending payment session */}
        {hasPendingSession && (
          <div
            className={`mt-6 rounded-xl border p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
              isSessionExpired
                ? 'border-red-400/50 bg-red-500/10'
                : 'border-amber-400/50 bg-amber-500/10'
            }`}
          >
            <div className="flex items-start gap-3">
              <Clock
                className={`mt-0.5 h-4 w-4 shrink-0 ${
                  isSessionExpired ? 'text-red-300' : 'text-amber-300'
                }`}
              />
              <div className="space-y-1">
                <p className="text-sm font-semibold text-white">
                  {isSessionExpired
                    ? 'Your previous payment session has expired'
                    : `You have a payment in progress (${formatCountdown(remainingMs)} remaining)`}
                </p>
                <p className="text-sm text-white/85 leading-relaxed">
                  {isSessionExpired
                    ? "If you completed the payment, check its status before trying again. We also check automatically before starting a new payment, so you won't be charged twice."
                    : "Resume your payment, or check its status if you've already paid."}
                </p>
                {pendingNotice && (
                  <p className="text-sm font-medium text-amber-200 pt-1">{pendingNotice}</p>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {!isSessionExpired && pendingBooking.paymentUrl && (
                <a
                  href={pendingBooking.paymentUrl}
                  className="inline-flex items-center gap-1.5 rounded-md bg-white px-3.5 py-2 text-sm font-semibold text-black hover:bg-white/90 transition-colors"
                >
                  Resume payment
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              )}
              <button
                type="button"
                onClick={() => verifyPendingBooking(pendingBooking.uid)}
                disabled={checkingPending}
                className="inline-flex items-center gap-1.5 rounded-md border border-white/30 bg-white/[0.06] px-3.5 py-2 text-sm font-medium text-white hover:bg-white/10 transition-colors cursor-pointer disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${checkingPending ? 'animate-spin' : ''}`}
                />
                {checkingPending ? 'Checking…' : 'Check status'}
              </button>
            </div>
          </div>
        )}

        {normalizedDisplayItems.length === 0 ? (
          <div className="mt-6 rounded-xl border border-white/20 bg-[#161922] p-12 text-center space-y-4">
            <p className="text-white/85 text-sm">Your checkout is empty.</p>
            <div className="flex items-center justify-center gap-4">
              <Link href="/cart" className="btn-primary">
                Go to Cart
              </Link>
              <Link
                href="/workshop"
                className="text-sm font-medium text-orange-400 hover:underline"
              >
                Browse workshops
              </Link>
            </div>
          </div>
        ) : (
          <div className="mt-6 space-y-6">
            <TeamRosterBuilder
              items={normalizedDisplayItems}
              leaderCode={attendeeDetails.unique_code || 'YOU'}
              leaderName={attendeeDetails.name}
              onChange={setTeamState}
            />

            {/* Bill */}
            <article className="overflow-hidden rounded-xl border border-white/20 bg-[#161922] shadow-[0_20px_60px_-20px_rgba(0,0,0,0.85)]">
              <div className="h-1.5 bg-gradient-to-r from-orange-500 to-amber-400" />

              {/* Bill header */}
              <header className="flex flex-col sm:flex-row sm:items-start justify-between gap-6 bg-white/[0.03] px-6 sm:px-10 pt-8 pb-7">
                <div className="flex items-center gap-3.5">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src="/assets/dhanak-logo.png"
                    alt="Dhanak 2027"
                    className="h-14 w-14 object-contain"
                  />
                  <div>
                    <p className="text-lg font-semibold tracking-wide text-white">Dhanak 2027</p>
                    <p className="text-sm text-white/75">
                      Indian Institute of Space Science and Technology
                    </p>
                  </div>
                </div>
                <div className="sm:text-right">
                  <p className="text-xs font-semibold uppercase tracking-[0.18em] text-amber-300">
                    Order Summary
                  </p>
                  <dl className="mt-2.5 space-y-1 text-sm">
                    <div className="flex sm:justify-end gap-3">
                      <dt className="text-white/70">Date</dt>
                      <dd className="text-white font-medium tabular-nums">{billDate}</dd>
                    </div>
                    {attendeeDetails.unique_code && (
                      <div className="flex sm:justify-end gap-3">
                        <dt className="text-white/70">Dhanak ID</dt>
                        <dd className="text-white font-mono font-medium">
                          {attendeeDetails.unique_code}
                        </dd>
                      </div>
                    )}
                    <div className="flex sm:justify-end gap-3">
                      <dt className="text-white/70">Status</dt>
                      <dd className="font-medium text-amber-400">Awaiting payment</dd>
                    </div>
                  </dl>
                </div>
              </header>

              {/* Billed to */}
              <section className="grid grid-cols-1 sm:grid-cols-2 gap-6 border-t border-white/15 px-6 sm:px-10 py-6">
                <div className="min-w-0">
                  <p className="text-xs font-semibold uppercase tracking-[0.18em] text-white/70">
                    Billed to
                  </p>
                  <p className="mt-2 text-sm font-semibold text-white truncate">
                    {attendeeDetails.name || '—'}
                  </p>
                  {attendeeDetails.college && (
                    <p className="mt-0.5 text-sm text-white/80 truncate">
                      {attendeeDetails.college}
                    </p>
                  )}
                </div>
                <div className="min-w-0 sm:text-right">
                  <p className="text-xs font-semibold uppercase tracking-[0.18em] text-white/70">
                    Contact
                  </p>
                  <p className="mt-2 text-sm font-medium text-white truncate">
                    {attendeeDetails.email || '—'}
                  </p>
                  <p className="mt-0.5 text-sm text-white/80 tabular-nums">
                    {attendeeDetails.phone || '—'}
                  </p>
                </div>
              </section>

              {/* Line items */}
              <section className="border-t border-white/15 px-6 sm:px-10 py-6">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-white/20 bg-white/[0.04] text-left text-xs uppercase tracking-[0.12em] text-white/80">
                        <th className="py-3 pl-2 pr-3 font-semibold w-8">#</th>
                        <th className="py-3 pr-3 font-semibold">Description</th>
                        <th className="py-3 px-3 font-semibold text-center">Qty</th>
                        <th className="py-3 px-3 font-semibold text-right">Rate</th>
                        <th className="py-3 pl-3 pr-2 font-semibold text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {normalizedDisplayItems.map((item, idx) => {
                        const qty = Number(item.qty) || 1;
                        const unit =
                          typeof item.unitPrice === 'number' ? item.unitPrice : 0;
                        const owned = registeredIds?.has(item.id);
                        return (
                          <tr
                            key={item.key || item.id || idx}
                            className="border-b border-white/15 align-top"
                          >
                            <td className="py-4 pl-2 pr-3 text-white/75 tabular-nums">
                              {idx + 1}
                            </td>
                            <td className="py-4 pr-3">
                              <p className="font-medium text-white">{item.title || item.id}</p>
                              {(item.kind || owned) && (
                                <p className="mt-0.5 text-xs text-white/70">
                                  {item.kind
                                    ? `${item.kind.charAt(0).toUpperCase()}${item.kind.slice(1)}`
                                    : ''}
                                  {item.kind && owned ? ' · ' : ''}
                                  {owned ? (
                                    <span className="font-medium text-amber-300">Already registered</span>
                                  ) : null}
                                </p>
                              )}
                            </td>
                            <td className="py-4 px-3 text-center text-white/90 tabular-nums">
                              {qty}
                            </td>
                            <td className="py-4 px-3 text-right text-white/90 tabular-nums whitespace-nowrap">
                              {formatINR(unit)}
                            </td>
                            <td className="py-4 pl-3 pr-2 text-right font-medium text-white tabular-nums whitespace-nowrap">
                              {formatINR(unit * qty)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Totals */}
                <div className="mt-5 flex justify-end">
                  <dl className="w-full sm:w-72 space-y-2.5 text-sm">
                    <div className="flex justify-between text-white/85">
                      <dt>Subtotal</dt>
                      <dd className="tabular-nums font-medium">
                        {formatINR(pricing.originalSubtotal)}
                      </dd>
                    </div>
                    {pricing.appliedCombos.map((combo) => (
                      <div
                        key={combo.id}
                        className="flex justify-between gap-3 text-emerald-300"
                      >
                        <dt className="truncate">{combo.name}</dt>
                        <dd className="shrink-0 tabular-nums font-medium">
                          −{formatINR(combo.savings)}
                        </dd>
                      </div>
                    ))}
                    <div className="flex justify-between items-baseline border-t border-white/25 pt-3">
                      <dt className="font-semibold text-white">Total payable</dt>
                      <dd className="text-xl font-bold text-orange-400 tabular-nums">
                        {formatINR(totalAmount)}
                      </dd>
                    </div>
                    <p className="text-right text-xs text-white/70">
                      Inclusive of all charges
                    </p>
                  </dl>
                </div>
              </section>

              {/* Payment */}
              <footer className="border-t border-dashed border-white/25 bg-white/[0.04] px-6 sm:px-10 py-7 space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <p className="text-sm font-semibold text-white">Payment</p>
                    <p className="mt-1 text-sm text-white/80 leading-relaxed max-w-md">
                      You&apos;ll be redirected to TiQR Events, our ticketing partner.
                      Please complete the payment within 5 minutes. Your pass is
                      issued automatically once payment is confirmed.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2 sm:justify-end">
                    {[
                      { icon: Smartphone, label: 'UPI' },
                      { icon: QrCode, label: 'QR' },
                      { icon: CreditCard, label: 'Cards' },
                      { icon: Building2, label: 'Net banking' },
                    ].map(({ icon: Icon, label }) => (
                      <span
                        key={label}
                        className="inline-flex items-center gap-1.5 rounded-md border border-white/25 bg-white/[0.06] px-2.5 py-1.5 text-xs font-medium text-white/90"
                      >
                        <Icon className="h-3.5 w-3.5 text-amber-300" />
                        {label}
                      </span>
                    ))}
                  </div>
                </div>

                {alreadyOwnedItems.length > 0 && (
                  <div className="rounded-md border border-amber-400/50 bg-amber-500/15 p-3.5 flex items-start gap-2.5 text-sm">
                    <AlertCircle className="h-4 w-4 text-amber-300 shrink-0 mt-0.5" />
                    <p className="text-amber-100 leading-relaxed">
                      You&apos;re already registered for{' '}
                      {alreadyOwnedItems.map((i) => i.title || i.id).join(', ')}.
                      Remove it from your cart to avoid paying twice.
                    </p>
                  </div>
                )}

                {errorBanner && (
                  <div className="rounded-md border border-red-400/50 bg-red-500/15 p-3.5 flex items-start gap-2.5 text-sm">
                    <AlertCircle className="h-4 w-4 text-red-300 shrink-0 mt-0.5" />
                    <p className="text-red-100 leading-relaxed">{errorBanner}</p>
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleProceedToTiqr}
                  disabled={ctaDisabled}
                  className="w-full flex items-center justify-center gap-2 rounded-lg bg-orange-500 px-5 py-3.5 text-[15px] font-semibold text-black hover:bg-orange-400 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {processing ? (
                    <>
                      <RefreshCw className="h-4 w-4 animate-spin" />
                      <span>{processStep || 'Redirecting…'}</span>
                    </>
                  ) : alreadyOwnedItems.length > 0 ? (
                    <span>Remove registered items to continue</span>
                  ) : !teamState.isAllTeamsValid ? (
                    <span>Complete team details to continue</span>
                  ) : (
                    <>
                      <Lock className="h-4 w-4" />
                      <span>
                        {totalAmount === 0
                          ? 'Confirm registration'
                          : hasPendingSession && !isSessionExpired
                            ? `Start new payment · ${formatINR(totalAmount)}`
                            : `Proceed to pay ${formatINR(totalAmount)}`}
                      </span>
                    </>
                  )}
                </button>

                <p className="text-center text-xs text-white/70 leading-relaxed">
                  By continuing, you agree to our{' '}
                  <Link
                    href="/terms-and-conditions"
                    className="text-white/90 underline underline-offset-2 hover:text-amber-300"
                  >
                    Terms
                  </Link>
                  ,{' '}
                  <Link
                    href="/privacy-policy"
                    className="text-white/90 underline underline-offset-2 hover:text-amber-300"
                  >
                    Privacy
                  </Link>
                  ,{' '}
                  <Link
                    href="/refund-policy"
                    className="text-white/90 underline underline-offset-2 hover:text-amber-300"
                  >
                    Refund
                  </Link>{' '}
                  and{' '}
                  <Link
                    href="/shipping-policy"
                    className="text-white/90 underline underline-offset-2 hover:text-amber-300"
                  >
                    Delivery
                  </Link>{' '}
                  policies.
                </p>
              </footer>
            </article>

            <p className="flex items-center justify-center gap-1.5 text-xs text-white/75">
              <Lock className="h-3.5 w-3.5 text-white/75" />
              Payments are securely processed by TiQR Events
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
