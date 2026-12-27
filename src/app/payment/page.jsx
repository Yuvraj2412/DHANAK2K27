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
    <div className="min-h-screen bg-[#0B0D10] flex items-center justify-center text-white">
      <p className="text-sm text-white/50">Loading checkout…</p>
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

  return (
    <div className="min-h-screen bg-[#0B0D10] text-white pt-24 pb-20 px-4 sm:px-6">
      <div className="mx-auto max-w-5xl">
        {/* Header */}
        <div className="mb-8">
          <Link
            href="/cart"
            className="inline-flex items-center gap-1.5 text-sm text-white/50 hover:text-white transition-colors"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to cart
          </Link>
          <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight">
                Checkout
              </h1>
              <p className="mt-1 text-sm text-white/55">
                Review your order before continuing to payment.
              </p>
            </div>
            <div className="inline-flex items-center gap-1.5 text-xs text-white/45">
              <Lock className="h-3.5 w-3.5" />
              <span>Secure checkout by TiQR Events</span>
            </div>
          </div>
        </div>

        {/* Pending payment session */}
        {hasPendingSession && (
          <div
            className={`mb-6 rounded-lg border p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
              isSessionExpired
                ? 'border-red-500/30 bg-red-500/[0.06]'
                : 'border-amber-500/30 bg-amber-500/[0.06]'
            }`}
          >
            <div className="flex items-start gap-3">
              <Clock
                className={`mt-0.5 h-4 w-4 shrink-0 ${
                  isSessionExpired ? 'text-red-400' : 'text-amber-400'
                }`}
              />
              <div className="space-y-1">
                <p className="text-sm font-medium text-white">
                  {isSessionExpired
                    ? 'Your previous payment session has expired'
                    : `You have a payment in progress (${formatCountdown(remainingMs)} remaining)`}
                </p>
                <p className="text-sm text-white/60 leading-relaxed">
                  {isSessionExpired
                    ? "If you completed the payment, check its status before trying again. We also check automatically before starting a new payment, so you won't be charged twice."
                    : "Resume your payment, or check its status if you've already paid."}
                </p>
                {pendingNotice && (
                  <p className="text-sm text-amber-200/90 pt-1">{pendingNotice}</p>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {!isSessionExpired && pendingBooking.paymentUrl && (
                <a
                  href={pendingBooking.paymentUrl}
                  className="inline-flex items-center gap-1.5 rounded-md bg-white px-3.5 py-2 text-sm font-medium text-black hover:bg-white/90 transition-colors"
                >
                  Resume payment
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              )}
              <button
                type="button"
                onClick={() => verifyPendingBooking(pendingBooking.uid)}
                disabled={checkingPending}
                className="inline-flex items-center gap-1.5 rounded-md border border-white/15 px-3.5 py-2 text-sm font-medium text-white hover:bg-white/5 transition-colors cursor-pointer disabled:opacity-50"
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
          <div className="rounded-lg border border-white/10 bg-white/[0.02] p-10 text-center space-y-4">
            <p className="text-white/65 text-sm">Your checkout is empty.</p>
            <div className="flex items-center justify-center gap-4">
              <Link href="/cart" className="btn-primary">
                Go to Cart
              </Link>
              <Link
                href="/workshop"
                className="text-sm text-orange-400 hover:underline"
              >
                Browse workshops
              </Link>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left column: team roster, contact details, payment info */}
            <div className="lg:col-span-7 space-y-6">
              <TeamRosterBuilder
                items={normalizedDisplayItems}
                leaderCode={attendeeDetails.unique_code || 'YOU'}
                leaderName={attendeeDetails.name}
                onChange={setTeamState}
              />

              <section className="rounded-lg border border-white/10 bg-white/[0.02]">
                <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
                  <h2 className="text-base font-semibold">Contact details</h2>
                  <Link
                    href="/profile"
                    className="text-sm text-white/50 hover:text-white transition-colors"
                  >
                    Edit
                  </Link>
                </div>
                <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4 px-5 py-4 text-sm">
                  <div className="min-w-0">
                    <dt className="text-white/45">Name</dt>
                    <dd className="mt-0.5 text-white truncate">
                      {attendeeDetails.name || '—'}
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-white/45">Email</dt>
                    <dd className="mt-0.5 text-white truncate">
                      {attendeeDetails.email || '—'}
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-white/45">Phone</dt>
                    <dd className="mt-0.5 text-white truncate">
                      {attendeeDetails.phone || '—'}
                    </dd>
                  </div>
                  {attendeeDetails.college && (
                    <div className="min-w-0">
                      <dt className="text-white/45">College</dt>
                      <dd className="mt-0.5 text-white truncate">
                        {attendeeDetails.college}
                      </dd>
                    </div>
                  )}
                </dl>
              </section>

              <section className="rounded-lg border border-white/10 bg-white/[0.02]">
                <div className="border-b border-white/10 px-5 py-4">
                  <h2 className="text-base font-semibold">Payment</h2>
                </div>
                <div className="px-5 py-4 space-y-4">
                  <p className="text-sm text-white/60 leading-relaxed">
                    You&apos;ll be redirected to TiQR Events, our ticketing partner,
                    to complete your payment. Please complete it within 5 minutes.
                    Your pass is issued automatically once the payment is confirmed.
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {[
                      { icon: Smartphone, label: 'UPI' },
                      { icon: QrCode, label: 'UPI QR' },
                      { icon: CreditCard, label: 'Cards' },
                      { icon: Building2, label: 'Net banking' },
                    ].map(({ icon: Icon, label }) => (
                      <div
                        key={label}
                        className="flex items-center gap-2 rounded-md border border-white/10 px-3 py-2.5 text-sm text-white/75"
                      >
                        <Icon className="h-4 w-4 text-white/45" />
                        <span>{label}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </section>
            </div>

            {/* Right column: order summary + pay button */}
            <div className="lg:col-span-5 lg:sticky lg:top-24">
              <section className="rounded-lg border border-white/10 bg-white/[0.02]">
                <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
                  <h2 className="text-base font-semibold">Order summary</h2>
                  <span className="text-sm text-white/45">
                    {normalizedDisplayItems.length} item
                    {normalizedDisplayItems.length > 1 ? 's' : ''}
                  </span>
                </div>

                <ul className="divide-y divide-white/[0.06] px-5">
                  {normalizedDisplayItems.map((item, idx) => {
                    const qty = Number(item.qty) || 1;
                    const unit =
                      typeof item.unitPrice === 'number' ? item.unitPrice : 0;
                    const owned = registeredIds?.has(item.id);
                    return (
                      <li
                        key={item.key || item.id || idx}
                        className="flex items-start justify-between gap-4 py-3.5"
                      >
                        <div className="min-w-0">
                          <p className="text-sm text-white">
                            {item.title || item.id}
                          </p>
                          <p className="mt-0.5 text-xs text-white/45">
                            Qty {qty}
                            {item.kind ? ` · ${item.kind.charAt(0).toUpperCase()}${item.kind.slice(1)}` : ''}
                            {owned ? ' · Already registered' : ''}
                          </p>
                        </div>
                        <span className="text-sm text-white shrink-0 tabular-nums">
                          {formatINR(unit * qty)}
                        </span>
                      </li>
                    );
                  })}
                </ul>

                <div className="border-t border-white/10 px-5 py-4 space-y-2 text-sm">
                  <div className="flex justify-between text-white/60">
                    <span>Subtotal</span>
                    <span className="tabular-nums">
                      {formatINR(pricing.originalSubtotal)}
                    </span>
                  </div>
                  {pricing.appliedCombos.map((combo) => (
                    <div
                      key={combo.id}
                      className="flex justify-between gap-2 text-emerald-400"
                    >
                      <span className="truncate">{combo.name}</span>
                      <span className="shrink-0 tabular-nums">
                        −{formatINR(combo.savings)}
                      </span>
                    </div>
                  ))}
                  <div className="flex justify-between items-baseline pt-3 mt-1 border-t border-white/10">
                    <span className="font-medium text-white">Total</span>
                    <span className="text-lg font-semibold text-white tabular-nums">
                      {formatINR(totalAmount)}
                    </span>
                  </div>
                </div>

                <div className="border-t border-white/10 px-5 py-5 space-y-4">
                  {alreadyOwnedItems.length > 0 && (
                    <div className="rounded-md border border-amber-500/30 bg-amber-500/[0.06] p-3 flex items-start gap-2.5 text-sm">
                      <AlertCircle className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
                      <p className="text-amber-100/85 leading-relaxed">
                        You&apos;re already registered for{' '}
                        {alreadyOwnedItems.map((i) => i.title || i.id).join(', ')}.
                        Remove it from your cart to avoid paying twice.
                      </p>
                    </div>
                  )}

                  {errorBanner && (
                    <div className="rounded-md border border-red-500/30 bg-red-500/[0.06] p-3 flex items-start gap-2.5 text-sm">
                      <AlertCircle className="h-4 w-4 text-red-400 shrink-0 mt-0.5" />
                      <p className="text-red-100/85 leading-relaxed">
                        {errorBanner}
                      </p>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={handleProceedToTiqr}
                    disabled={ctaDisabled}
                    className="w-full flex items-center justify-center gap-2 rounded-md bg-orange-500 px-5 py-3 text-sm font-semibold text-black hover:bg-orange-400 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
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
                              : `Pay ${formatINR(totalAmount)}`}
                        </span>
                      </>
                    )}
                  </button>

                  <p className="text-xs text-white/40 leading-relaxed">
                    By continuing, you agree to our{' '}
                    <Link
                      href="/terms-and-conditions"
                      className="text-white/60 underline-offset-2 hover:underline"
                    >
                      Terms
                    </Link>
                    ,{' '}
                    <Link
                      href="/privacy-policy"
                      className="text-white/60 underline-offset-2 hover:underline"
                    >
                      Privacy
                    </Link>
                    ,{' '}
                    <Link
                      href="/refund-policy"
                      className="text-white/60 underline-offset-2 hover:underline"
                    >
                      Refund
                    </Link>{' '}
                    and{' '}
                    <Link
                      href="/shipping-policy"
                      className="text-white/60 underline-offset-2 hover:underline"
                    >
                      Delivery
                    </Link>{' '}
                    policies.
                  </p>
                </div>
              </section>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
