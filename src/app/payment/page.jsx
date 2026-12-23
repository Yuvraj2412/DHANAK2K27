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
  ShieldCheck,
  Lock,
  CreditCard,
  Building2,
  Smartphone,
  QrCode,
  ArrowLeft,
  CheckCircle2,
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
import { isTestItemId } from '@/lib/testingItems';
import TeamRosterBuilder from '../components/TeamRosterBuilder';

function formatCountdown(ms) {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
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
    <div className="min-h-screen bg-[#090B0E] flex items-center justify-center text-white">
      <p className="text-xs font-mono uppercase tracking-widest text-white/60">
        Loading TiQR Checkout…
      </p>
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
  // (sandbox test-* items are exempt so admins can run repeated test checkouts)
  const alreadyOwnedItems = useMemo(() => {
    if (!registeredIds || registeredIds.size === 0) return [];
    return normalizedDisplayItems.filter(
      (item) => !isTestItemId(item.id) && registeredIds.has(item.id)
    );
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
        setProcessStep('Checking previous TiQR booking to prevent duplicate payment…');
        const check = await verifyPendingBooking(pendingBooking.uid, {
          silent: true,
        });
        if (check.confirmed) {
          return;
        }
      }

      setProcessStep('Creating secure TiQR booking…');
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

  return (
    <div className="min-h-screen bg-[#07080B] text-white pt-24 pb-20 px-4 sm:px-6 relative overflow-hidden">
      <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_75%_45%_at_50%_-15%,rgba(255,107,0,0.12),transparent_60%)]" />

      <div className="relative z-10 mx-auto max-w-5xl">
        {/* Top bar */}
        <div className="flex flex-wrap items-center justify-between gap-4 mb-8">
          <div>
            <Link
              href="/cart"
              className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-widest text-white/55 hover:text-orange-400 transition-colors mb-2"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Cart
            </Link>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">
              Secure Payment Gateway
            </h1>
            <p className="text-xs sm:text-sm text-white/55 mt-1">
              Review your Dhanak 2027 passes and continue to the official TiQR Events payment portal.
            </p>
          </div>

          <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-1.5 text-[11px] font-mono uppercase tracking-wider text-emerald-300">
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>Powered by TiQR Events</span>
          </div>
        </div>

        {/* Pending / 5-Minute Session Recovery Banner */}
        {hasPendingSession && (
          <div
            className={`mb-6 rounded-2xl border p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
              isSessionExpired
                ? 'border-red-500/35 bg-red-500/10'
                : 'border-amber-500/35 bg-amber-500/10'
            }`}
          >
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider">
                <Clock
                  className={`h-4 w-4 ${
                    isSessionExpired ? 'text-red-400' : 'text-amber-400'
                  }`}
                />
                <span className={isSessionExpired ? 'text-red-300' : 'text-amber-300'}>
                  {isSessionExpired
                    ? 'Previous 5-Min Payment Window Expired'
                    : `Pending TiQR Payment Session · ${formatCountdown(remainingMs)} left`}
                </span>
              </div>
              <p className="text-xs text-white/75 leading-relaxed">
                {isSessionExpired
                  ? 'If you completed UPI/card payment right as the 5-minute window ended, click "Verify Previous Payment" below—we also automatically check before starting any new booking so you are never double-charged.'
                  : 'You already opened a TiQR payment session for this cart. Resume it or verify if your payment already went through before starting a new one.'}
              </p>
              {pendingNotice && (
                <p className="text-[11px] font-medium text-amber-200 pt-1">
                  {pendingNotice}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {!isSessionExpired && pendingBooking.paymentUrl && (
                <a
                  href={pendingBooking.paymentUrl}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-amber-400 px-3.5 py-2 text-[11px] font-bold uppercase tracking-wider text-black hover:bg-amber-300 transition-colors"
                >
                  <span>Resume TiQR</span>
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              )}
              <button
                type="button"
                onClick={() => verifyPendingBooking(pendingBooking.uid)}
                disabled={checkingPending}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/20 bg-black/40 px-3.5 py-2 text-[11px] font-bold uppercase tracking-wider text-white hover:border-amber-400/60 transition-colors cursor-pointer disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${checkingPending ? 'animate-spin' : ''}`}
                />
                <span>
                  {checkingPending ? 'Checking…' : 'Verify Previous Payment'}
                </span>
              </button>
            </div>
          </div>
        )}

        {normalizedDisplayItems.length === 0 ? (
          <div className="rounded-2xl border border-white/10 bg-[#101319] p-10 text-center space-y-4">
            <p className="text-white/65 text-sm">
              No items found in your checkout session.
            </p>
            <div className="flex items-center justify-center gap-4">
              <Link href="/cart" className="btn-primary">
                Go to Cart
              </Link>
              <Link
                href="/workshop"
                className="text-xs font-bold uppercase tracking-widest text-orange-400 hover:underline"
              >
                Browse Workshops →
              </Link>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left column: Order Summary & Attendee Details */}
            <div className="lg:col-span-5 space-y-5">
              <div className="rounded-2xl border border-white/10 bg-[#101319]/95 p-5 sm:p-6 shadow-2xl space-y-4">
                <div className="flex items-center justify-between border-b border-white/10 pb-3">
                  <div>
                    <p className="text-[10px] font-mono uppercase tracking-widest text-white/45">
                      Order Summary
                    </p>
                    <p className="text-xs text-white/70 mt-0.5">
                      {normalizedDisplayItems.length} item
                      {normalizedDisplayItems.length > 1 ? 's' : ''} selected
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-[10px] font-mono uppercase tracking-widest text-white/45">
                      Total Payable
                    </p>
                    <p className="text-2xl font-bold text-amber-400 font-mono">
                      ₹{totalAmount}
                    </p>
                  </div>
                </div>

                {/* Line Items */}
                <div className="space-y-2.5">
                  {normalizedDisplayItems.map((item, idx) => {
                    const qty = Number(item.qty) || 1;
                    const unit =
                      typeof item.unitPrice === 'number' ? item.unitPrice : 0;
                    const owned = !isTestItemId(item.id) && registeredIds?.has(item.id);
                    const lineAmount = Math.round(unit * qty * 100) / 100;
                    return (
                      <div
                        key={item.key || item.id || idx}
                        className="flex items-start justify-between gap-3 rounded-xl border border-white/[0.07] bg-black/35 px-3.5 py-2.5"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-white truncate">
                            {item.title || item.id}
                          </p>
                          <p className="text-[11px] text-white/45 font-mono">
                            Qty: {qty}
                            {item.kind ? ` · ${item.kind}` : ''}
                            {owned ? ' · Already Registered' : ''}
                          </p>
                        </div>
                        <span className="text-xs font-bold font-mono text-amber-300 shrink-0">
                          ₹{lineAmount}
                        </span>
                      </div>
                    );
                  })}
                </div>

                {/* Subtotal & Combos */}
                <div className="border-t border-white/10 pt-3 space-y-1.5 text-xs">
                  <div className="flex justify-between text-white/60">
                    <span>Subtotal</span>
                    <span className="font-mono">₹{pricing.originalSubtotal}</span>
                  </div>
                  {pricing.appliedCombos.map((combo) => (
                    <div
                      key={combo.id}
                      className="flex justify-between gap-2 text-emerald-400"
                    >
                      <span className="truncate">✓ {combo.name}</span>
                      <span className="font-mono shrink-0">
                        -₹{combo.savings}
                      </span>
                    </div>
                  ))}
                  <div className="flex justify-between items-baseline pt-2 border-t border-white/10 text-sm font-bold">
                    <span className="text-white/90">Amount Payable</span>
                    <span className="text-amber-400 font-mono text-base">
                      ₹{totalAmount}.00
                    </span>
                  </div>
                </div>

                {/* Attendee summary */}
                <div className="rounded-xl border border-white/10 bg-black/40 p-3.5 space-y-1 text-xs">
                  <p className="text-[10px] font-mono uppercase tracking-widest text-white/40 mb-1">
                    Registrant Details (Prefilled in TiQR)
                  </p>
                  <p className="font-semibold text-white">
                    {attendeeDetails.name || '—'}
                  </p>
                  <p className="text-white/70 truncate">
                    {attendeeDetails.email || '—'}
                  </p>
                  <p className="text-white/60 font-mono">
                    {attendeeDetails.phone || '—'}
                  </p>
                  {attendeeDetails.college && (
                    <p className="text-white/50 truncate">
                      {attendeeDetails.college}
                    </p>
                  )}
                </div>
              </div>

              <div className="rounded-xl border border-white/10 bg-[#101319]/80 p-4 flex items-start gap-2.5 text-[11px] text-white/55">
                <Lock className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
                <p className="leading-relaxed">
                  Payments are processed on TiQR Events&apos; official hosted checkout and verified server-to-server via TiQR booking confirmation and webhook before issuing your Dhanak pass.
                </p>
              </div>
            </div>

            {/* Right column: Team Roster (if group events) + TiQR Launch Card */}
            <div className="lg:col-span-7 space-y-5">
              <TeamRosterBuilder
                items={normalizedDisplayItems}
                leaderCode={attendeeDetails.unique_code || 'YOU'}
                leaderName={attendeeDetails.name}
                onChange={setTeamState}
              />

              <div className="rounded-2xl border border-orange-500/25 bg-[#101319]/95 p-6 sm:p-7 shadow-2xl space-y-6">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-[10px] font-mono uppercase tracking-[0.22em] text-orange-400 flex items-center gap-1.5">
                      <ShieldCheck className="h-3.5 w-3.5" />
                      Official TiQR Events Portal
                    </p>
                    <h2 className="text-xl sm:text-2xl font-bold mt-1">
                      Complete Your Payment
                    </h2>
                    <p className="text-xs sm:text-sm text-white/55 mt-1">
                      Complete payment within 5 minutes after opening TiQR. If a UPI/bank debit settles right at the boundary, our webhook and verification checks still issue your pass automatically.
                    </p>
                  </div>
                </div>

                {alreadyOwnedItems.length > 0 && (
                  <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-4 flex items-start gap-3 text-xs text-amber-200">
                    <AlertCircle className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <p className="font-bold text-amber-300">
                        Already Registered Item Detected
                      </p>
                      <p className="leading-relaxed text-amber-200/85">
                        Your account is already registered for{' '}
                        {alreadyOwnedItems.map((i) => i.title || i.id).join(', ')}.
                        Return to Cart and remove it to avoid paying twice.
                      </p>
                    </div>
                  </div>
                )}

                {errorBanner && (
                  <div className="rounded-xl border border-red-500/35 bg-red-500/10 p-4 flex items-start gap-3 text-xs text-red-200">
                    <AlertCircle className="h-4 w-4 text-red-400 shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <p className="font-bold text-red-300">
                        Unable to Initiate TiQR Checkout
                      </p>
                      <p className="leading-relaxed text-red-200/85">
                        {errorBanner}
                      </p>
                    </div>
                  </div>
                )}

                {/* Supported Methods Grid */}
                <div>
                  <p className="text-[10px] font-mono uppercase tracking-widest text-white/45 mb-3">
                    Payment Options on TiQR Portal
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {[
                      {
                        icon: Smartphone,
                        label: 'UPI Apps',
                        sub: 'GPay, PhonePe, Paytm',
                      },
                      {
                        icon: QrCode,
                        label: 'UPI QR',
                        sub: 'Scan & pay instantly',
                      },
                      {
                        icon: CreditCard,
                        label: 'Cards',
                        sub: 'Visa, Mastercard, RuPay',
                      },
                      {
                        icon: Building2,
                        label: 'NetBanking',
                        sub: 'Major Indian banks',
                      },
                    ].map(({ icon: Icon, label, sub }) => (
                      <div
                        key={label}
                        className="rounded-xl border border-white/10 bg-black/35 p-3 space-y-1.5"
                      >
                        <Icon className="h-4 w-4 text-orange-400" />
                        <p className="text-xs font-bold text-white">{label}</p>
                        <p className="text-[10px] text-white/45 leading-snug">
                          {sub}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Verification Pipeline */}
                <div className="rounded-xl border border-white/10 bg-black/30 px-4 py-3">
                  <p className="text-[10px] font-mono uppercase tracking-widest text-white/40 mb-2">
                    Verification Pipeline
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px] text-white/75">
                    <div className="flex items-center gap-1.5">
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                      <span>1. TiQR Booking API</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                      <span>2. 5-Min Double-Pay Guard</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                      <span>3. Webhook + Pass Sync</span>
                    </div>
                  </div>
                </div>

                {/* CTA Button */}
                <button
                  type="button"
                  onClick={handleProceedToTiqr}
                  disabled={
                    processing ||
                    !teamState.isAllTeamsValid ||
                    alreadyOwnedItems.length > 0
                  }
                  className="w-full flex items-center justify-center gap-2.5 rounded-xl bg-gradient-to-r from-orange-500 to-amber-500 px-6 py-4 text-sm font-bold uppercase tracking-wider text-black hover:brightness-110 active:scale-[0.99] transition-all cursor-pointer disabled:opacity-50 shadow-lg shadow-orange-500/20"
                >
                  {processing ? (
                    <>
                      <RefreshCw className="h-4 w-4 animate-spin" />
                      <span>{processStep || 'Redirecting to TiQR…'}</span>
                    </>
                  ) : alreadyOwnedItems.length > 0 ? (
                    <span>Remove Already-Registered Items in Cart</span>
                  ) : !teamState.isAllTeamsValid ? (
                    <span>Complete Team Roster to Continue</span>
                  ) : (
                    <>
                      <span>
                        {totalAmount === 0
                          ? 'Confirm Free Registration via TiQR'
                          : hasPendingSession && !isSessionExpired
                            ? `Start New TiQR Payment — ₹${totalAmount}`
                            : `Continue to Payment — ₹${totalAmount} via TiQR`}
                      </span>
                      <ExternalLink className="h-4 w-4" />
                    </>
                  )}
                </button>

                <p className="text-[11px] text-center text-white/40 leading-relaxed">
                  By continuing, you agree to Dhanak&apos;s{' '}
                  <Link
                    href="/terms-and-conditions"
                    className="text-orange-400/80 hover:underline"
                  >
                    Terms &amp; Conditions
                  </Link>
                  ,{' '}
                  <Link
                    href="/privacy-policy"
                    className="text-orange-400/80 hover:underline"
                  >
                    Privacy Policy
                  </Link>
                  ,{' '}
                  <Link
                    href="/refund-policy"
                    className="text-orange-400/80 hover:underline"
                  >
                    Refund Policy
                  </Link>
                  , and{' '}
                  <Link
                    href="/shipping-policy"
                    className="text-orange-400/80 hover:underline"
                  >
                    Delivery Policy
                  </Link>
                  .
                </p>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
