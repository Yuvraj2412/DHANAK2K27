'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  FlaskConical,
  ShoppingCart,
  Truck,
  Sparkles,
  Check,
  Trash2,
  ArrowRight,
  Package,
  Tag,
  AlertCircle,
  CheckCircle2,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import useProfile from '../hooks/useProfile';
import { getTicketMap, getCostMap } from '@/lib/ticketStore';
import { calculateCartPricing } from '@/lib/workshopCombos';
import {
  TEST_MERCH_ITEM,
  TEST_DELIVERY_ITEM,
  TEST_WORKSHOPS,
  TEST_WORKSHOP_COMBOS,
} from '@/lib/testingItems';
import { showCartToast } from '@/lib/cartToast';
import { isProfileComplete, promptProfileCompletion } from '@/lib/profileCompletion';

function TicketStatusPill({ ticketId }) {
  if (ticketId) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-[10px] font-bold text-emerald-300">
        <CheckCircle2 size={11} /> TiQR #{ticketId}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/35 bg-amber-500/10 px-2.5 py-0.5 font-mono text-[10px] font-bold text-amber-300">
      <AlertCircle size={11} /> TiQR ID Pending
    </span>
  );
}

export default function TestingPage() {
  const router = useRouter();
  const { user } = useAuth();
  const { items, addItem, removeItem, hasItem, clear } = useCart();
  const { profile, save } = useProfile();

  const [ticketMap, setTicketMap] = useState({});
  const [costMap, setCostMap] = useState({});
  const [loadingTickets, setLoadingTickets] = useState(true);
  const [merchQty, setMerchQty] = useState(1);
  const [withDelivery, setWithDelivery] = useState(true);
  const [testAddress, setTestAddress] = useState('Hostel Block A, IIST Valiamala, Thiruvananthapuram 695547');

  useEffect(() => {
    let active = true;
    Promise.all([
      getTicketMap({ forceRefresh: true }).catch(() => ({})),
      getCostMap({ forceRefresh: true }).catch(() => ({})),
    ]).then(([tMap, cMap]) => {
      if (!active) return;
      setTicketMap(tMap || {});
      setCostMap(cMap || {});
      setLoadingTickets(false);
    });
    return () => {
      active = false;
    };
  }, []);

  const pricing = useMemo(() => calculateCartPricing(items), [items]);

  const merchPrice = costMap[TEST_MERCH_ITEM.id] ?? TEST_MERCH_ITEM.price;
  const deliveryPrice = costMap[TEST_DELIVERY_ITEM.id] ?? TEST_DELIVERY_ITEM.price;

  const ensureReady = () => {
    if (!user) {
      router.push('/login?redirect=/testing');
      return false;
    }
    if (!isProfileComplete(profile)) {
      showCartToast('Please complete your profile before testing checkout');
      promptProfileCompletion();
      router.push('/profile');
      return false;
    }
    return true;
  };

  const addTestMerch = async (includeDelivery, { forceDelivery = false } = {}) => {
    if (!ensureReady()) return;

    await addItem({
      key: TEST_MERCH_ITEM.key,
      id: TEST_MERCH_ITEM.id,
      kind: 'merch',
      ticketId: ticketMap[TEST_MERCH_ITEM.id] || null,
      title: `${TEST_MERCH_ITEM.title} (₹${merchPrice})`,
      subtitle: includeDelivery
        ? `Includes Test Delivery (+₹${deliveryPrice})`
        : 'Campus Pickup (No delivery fee)',
      priceLabel: `₹${merchPrice}`,
      unitPrice: merchPrice,
      accentColor: TEST_MERCH_ITEM.accentColor,
      qty: merchQty,
    });

    if (includeDelivery) {
      if (forceDelivery || !hasItem(TEST_DELIVERY_ITEM.key)) {
        await addItem({
          key: TEST_DELIVERY_ITEM.key,
          id: TEST_DELIVERY_ITEM.id,
          kind: 'addon',
          ticketId: ticketMap[TEST_DELIVERY_ITEM.id] || null,
          title: `${TEST_DELIVERY_ITEM.title} (₹${deliveryPrice})`,
          subtitle: testAddress.trim() || 'Test shipping address',
          priceLabel: `₹${deliveryPrice}`,
          unitPrice: deliveryPrice,
          accentColor: TEST_DELIVERY_ITEM.accentColor,
          qty: 1,
        });
      }
      if (testAddress.trim() && testAddress.trim() !== (profile?.address || '')) {
        save({ address: testAddress.trim() }).catch(() => {});
      }
      showCartToast(
        `Added Test Merch (₹${merchPrice}) + Delivery (₹${deliveryPrice})`
      );
    } else {
      showCartToast(`Added Test Merch (₹${merchPrice}) — Pickup`);
    }
  };

  const addStandaloneDelivery = async () => {
    if (!ensureReady()) return;
    await addItem({
      key: TEST_DELIVERY_ITEM.key,
      id: TEST_DELIVERY_ITEM.id,
      kind: 'addon',
      ticketId: ticketMap[TEST_DELIVERY_ITEM.id] || null,
      title: `${TEST_DELIVERY_ITEM.title} (₹${deliveryPrice})`,
      subtitle: testAddress.trim() || 'Test shipping address',
      priceLabel: `₹${deliveryPrice}`,
      unitPrice: deliveryPrice,
      accentColor: TEST_DELIVERY_ITEM.accentColor,
      qty: 1,
    });
    showCartToast(`Added Test Merch Delivery (₹${deliveryPrice})`);
  };

  const addTestWorkshop = async (ws) => {
    if (!ensureReady()) return;
    const price = costMap[ws.id] ?? ws.price;
    await addItem({
      key: ws.key,
      id: ws.id,
      kind: 'workshop',
      ticketId: ticketMap[ws.id] || null,
      title: ws.title,
      subtitle: ws.subtitle,
      priceLabel: `₹${price}`,
      unitPrice: price,
      accentColor: ws.accentColor,
      qty: 1,
    });
    showCartToast(`Added ${ws.title}`);
  };

  const applyPreset = async (preset) => {
    if (!ensureReady()) return;
    await clear();

    const wsById = Object.fromEntries(TEST_WORKSHOPS.map((w) => [w.id, w]));

    if (preset === 'merch-only') {
      await addTestMerch(false);
    } else if (preset === 'merch-delivery') {
      await addTestMerch(true, { forceDelivery: true });
    } else if (preset === 'combo-2-3') {
      await addTestWorkshop(wsById['test-ws-2']);
      await addTestWorkshop(wsById['test-ws-3']);
      showCartToast('Preset loaded: ₹2 + ₹3 Named Combo → ₹4');
    } else if (preset === 'flat-2-4') {
      await addTestWorkshop(wsById['test-ws-2']);
      await addTestWorkshop(wsById['test-ws-4']);
      showCartToast('Preset loaded: ₹2 + ₹4 Flat ₹1 Off → ₹5');
    } else if (preset === 'mixed-all') {
      await addTestMerch(true, { forceDelivery: true });
      await addTestWorkshop(wsById['test-ws-2']);
      await addTestWorkshop(wsById['test-ws-4']);
      showCartToast('Preset loaded: Merch + Delivery + ₹2/₹4 Combo');
    }
  };

  return (
    <div className="relative min-h-screen bg-[#030508] text-white overflow-hidden">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_80%_45%_at_50%_-15%,rgba(255,95,0,0.16),transparent_60%)]" />

      <div className="relative z-10 mx-auto max-w-5xl px-5 pt-28 pb-24 md:pt-32 space-y-10">
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-white/10 pb-6">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-orange-500/35 bg-orange-500/10 px-3 py-1 font-mono text-[10px] font-bold uppercase tracking-[0.22em] text-amber-300 mb-3">
              <FlaskConical size={12} /> Payment Gateway Testing Sandbox
            </div>
            <h1 className="text-3xl md:text-5xl font-black tracking-tight text-white">
              Testing Section
            </h1>
            <p className="mt-2 max-w-2xl text-sm text-white/65">
              Low-value ₹1–₹4 items isolated from live Dhanak 2027 events and workshops. Use this
              page to verify TiQR live checkout, merch + delivery locking, named workshop combos,
              and flat ₹1 off bundles end-to-end.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {items.length > 0 && (
              <button
                type="button"
                onClick={() => clear()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-red-500/35 bg-red-500/10 px-3.5 py-2.5 text-xs font-bold text-red-300 hover:bg-red-500/20"
              >
                <Trash2 size={14} /> Clear Cart
              </button>
            )}
            <Link
              href="/cart"
              className="btn-primary inline-flex items-center gap-2 text-xs"
            >
              <ShoppingCart size={14} />
              Go to Cart ({items.length})
              <ArrowRight size={14} />
            </Link>
          </div>
        </div>

        {/* Live Cart Pricing Preview */}
        {items.length > 0 && (
          <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/[0.06] p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-emerald-300">
                  Live Cart Preview ({items.length} line{items.length > 1 ? 's' : ''})
                </p>
                <p className="text-sm text-white/80 mt-0.5">
                  Subtotal:{' '}
                  <span className={pricing.totalDiscount > 0 ? 'line-through text-white/45' : 'font-bold text-white'}>
                    ₹{pricing.originalSubtotal}
                  </span>
                  {pricing.totalDiscount > 0 && (
                    <span className="ml-2 font-bold text-emerald-300">
                      −₹{pricing.totalDiscount} combo savings
                    </span>
                  )}
                  <span className="ml-3 text-base font-black text-amber-300">
                    Final: ₹{pricing.finalTotal}
                  </span>
                </p>
              </div>
              <Link href="/cart" className="btn-primary text-xs inline-flex items-center gap-1.5">
                Proceed to Checkout <ArrowRight size={13} />
              </Link>
            </div>
            {pricing.appliedCombos.length > 0 && (
              <div className="flex flex-wrap gap-2 pt-1">
                {pricing.appliedCombos.map((c) => (
                  <span
                    key={c.id}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-200"
                  >
                    <Sparkles size={12} />
                    {c.name}: ₹{c.originalPrice} → ₹{c.comboPrice} (TiQR key:{' '}
                    <code className="font-mono text-amber-200">
                      {ticketMap[c.id] ? `${c.id} (#${ticketMap[c.id]})` : `${c.id} (pending)`}
                    </code>
                    )
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {/* One-Click Test Scenarios */}
        <section className="space-y-3">
          <h2 className="font-mono text-xs uppercase tracking-[0.22em] text-orange-400">
            Quick One-Click Test Scenarios
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
            {[
              { id: 'merch-only', label: 'Merch Only', sub: '₹1 (Pickup)' },
              { id: 'merch-delivery', label: 'Merch + Delivery', sub: `₹${merchPrice} + ₹${deliveryPrice} = ₹${Math.round((merchPrice + deliveryPrice) * 100) / 100}` },
              { id: 'combo-2-3', label: '₹2 + ₹3 Combo', sub: 'Named Combo → ₹4' },
              { id: 'flat-2-4', label: '₹2 + ₹4 Flat ₹1 Off', sub: 'Basic Combo → ₹5' },
              { id: 'mixed-all', label: 'Mixed Cart', sub: 'Merch + Deliv + ₹2/₹4' },
            ].map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => applyPreset(p.id)}
                className="rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-3 text-left transition hover:border-orange-500/45 hover:bg-orange-500/10"
              >
                <p className="text-xs font-bold text-white">{p.label}</p>
                <p className="text-[11px] font-mono text-amber-300/85 mt-0.5">{p.sub}</p>
              </button>
            ))}
          </div>
        </section>

        {/* Section 1: Merch & Merch Delivery (₹1 and ₹1.5) */}
        <section className="space-y-4">
          <div className="flex items-center gap-2">
            <Package size={18} className="text-orange-400" />
            <h2 className="text-xl font-bold text-white">
              1. Merch &amp; Merch Delivery Test (₹{merchPrice} &amp; ₹{deliveryPrice})
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {/* Test Merch (₹1) */}
            <div className="glass-card rounded-2xl border border-orange-500/25 p-6 flex flex-col justify-between space-y-5">
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[10px] uppercase tracking-[0.2em] text-orange-400">
                    Merch · id: test-merch
                  </span>
                  {!loadingTickets && <TicketStatusPill ticketId={ticketMap[TEST_MERCH_ITEM.id]} />}
                </div>
                <h3 className="text-lg font-bold text-white">
                  {TEST_MERCH_ITEM.title} — <span className="text-amber-300">₹{merchPrice}</span>
                </h3>
                <p className="text-xs text-white/60">{TEST_MERCH_ITEM.subtitle}</p>

                {/* Delivery toggle */}
                <div className="space-y-2 pt-1">
                  <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-white/55">
                    Delivery Mode
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setWithDelivery(false)}
                      className={`rounded-xl border px-3 py-2 text-xs font-bold transition ${
                        !withDelivery
                          ? 'border-orange-500 bg-orange-500/20 text-amber-200'
                          : 'border-white/10 bg-black/40 text-white/60 hover:text-white'
                      }`}
                    >
                      Pickup (₹{merchPrice})
                    </button>
                    <button
                      type="button"
                      onClick={() => setWithDelivery(true)}
                      className={`rounded-xl border px-3 py-2 text-xs font-bold transition inline-flex items-center justify-center gap-1.5 ${
                        withDelivery
                          ? 'border-orange-500 bg-orange-500/20 text-amber-200'
                          : 'border-white/10 bg-black/40 text-white/60 hover:text-white'
                      }`}
                    >
                      <Truck size={13} />
                      Deliver (+₹{deliveryPrice})
                    </button>
                  </div>
                </div>

                {withDelivery && (
                  <div>
                    <label className="block font-mono text-[10px] uppercase tracking-[0.18em] text-white/50 mb-1">
                      Test Shipping Address
                    </label>
                    <input
                      type="text"
                      value={testAddress}
                      onChange={(e) => setTestAddress(e.target.value)}
                      className="w-full rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-xs text-white focus:border-orange-500 focus:outline-none"
                    />
                  </div>
                )}

                <div className="flex items-center justify-between text-xs text-white/70 pt-1">
                  <span>Quantity</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setMerchQty((q) => Math.max(1, q - 1))}
                      className="h-7 w-7 rounded-lg border border-white/15 bg-black/40 font-bold"
                    >
                      −
                    </button>
                    <span className="w-6 text-center font-mono font-bold">{merchQty}</span>
                    <button
                      type="button"
                      onClick={() => setMerchQty((q) => q + 1)}
                      className="h-7 w-7 rounded-lg border border-white/15 bg-black/40 font-bold"
                    >
                      +
                    </button>
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => addTestMerch(withDelivery)}
                className="btn-primary w-full inline-flex items-center justify-center gap-2 text-xs"
              >
                <ShoppingCart size={14} />
                Add Test Merch (
                {withDelivery
                  ? `₹${Math.round((merchPrice * merchQty + deliveryPrice) * 100) / 100} incl. delivery`
                  : `₹${Math.round(merchPrice * merchQty * 100) / 100}`}
                )
              </button>
            </div>

            {/* Test Merch Delivery (₹1.5) */}
            <div className="glass-card rounded-2xl border border-amber-500/25 p-6 flex flex-col justify-between space-y-5">
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[10px] uppercase tracking-[0.2em] text-amber-300">
                    Addon · id: test-delivery
                  </span>
                  {!loadingTickets && (
                    <TicketStatusPill ticketId={ticketMap[TEST_DELIVERY_ITEM.id]} />
                  )}
                </div>
                <h3 className="text-lg font-bold text-white">
                  {TEST_DELIVERY_ITEM.title} —{' '}
                  <span className="text-amber-300">₹{deliveryPrice}</span>
                </h3>
                <p className="text-xs text-white/60">{TEST_DELIVERY_ITEM.subtitle}</p>
                <div className="rounded-xl border border-white/10 bg-black/40 p-3.5 text-xs text-white/65 space-y-1.5">
                  <p className="font-semibold text-white">How this mirrors production Merch:</p>
                  <p>
                    • Selecting <strong className="text-amber-200">Deliver (+₹{deliveryPrice})</strong> on
                    Test Merch auto-attaches this line in Cart.
                  </p>
                  <p>
                    • In Cart, <code className="text-amber-200">test-delivery</code> stays locked while{' '}
                    <code className="text-amber-200">test-merch</code> is present and auto-drops when
                    you remove Test Merch.
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={addStandaloneDelivery}
                className="btn-secondary w-full inline-flex items-center justify-center gap-2 text-xs"
              >
                <Truck size={14} />
                {hasItem(TEST_DELIVERY_ITEM.key)
                  ? 'Delivery Already in Cart'
                  : `Add Standalone Test Delivery (₹${deliveryPrice})`}
              </button>
            </div>
          </div>
        </section>

        {/* Section 2: Workshops, Named Combo (₹2+₹3) & Flat ₹1 Off (₹2+₹4) */}
        <section className="space-y-4">
          <div className="flex items-center gap-2">
            <Tag size={18} className="text-orange-400" />
            <h2 className="text-xl font-bold text-white">
              2. Combo &amp; Flat ₹1 Off Workshop Test (₹2, ₹3, ₹4)
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {TEST_WORKSHOPS.map((ws) => {
              const inCart = hasItem(ws.key);
              const price = costMap[ws.id] ?? ws.price;
              return (
                <div
                  key={ws.id}
                  className="glass-card rounded-2xl border border-white/10 p-5 flex flex-col justify-between space-y-4"
                >
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-orange-400">
                        {ws.id}
                      </span>
                      {!loadingTickets && <TicketStatusPill ticketId={ticketMap[ws.id]} />}
                    </div>
                    <h3 className="text-base font-bold text-white">{ws.title}</h3>
                    <p className="text-2xl font-black text-amber-300 font-mono">₹{price}</p>
                    <p className="text-xs text-white/55">{ws.subtitle}</p>
                  </div>

                  {inCart ? (
                    <button
                      type="button"
                      onClick={() => removeItem(ws.key)}
                      className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 py-2.5 text-xs font-bold text-emerald-300 hover:bg-red-500/15 hover:border-red-500/40 hover:text-red-300 transition"
                    >
                      <Check size={14} /> In Cart (Click to Remove)
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => addTestWorkshop(ws)}
                      className="btn-primary w-full inline-flex items-center justify-center gap-2 text-xs"
                    >
                      <ShoppingCart size={14} /> Add to Cart (₹{price})
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          {/* Combo Tickets Reference */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
            {[
              {
                id: TEST_WORKSHOP_COMBOS[0].id,
                title: 'Named Combo: ₹2 + ₹3',
                math: '₹5 → ₹4 (Save ₹1)',
                desc: 'Mirrors Space Combo / UAV Combo fixed bundle ticket',
              },
              {
                id: 'basic-combo-5',
                title: 'Flat ₹1 Off: ₹2 + ₹4',
                math: '₹6 → ₹5 (Flat ₹1 OFF)',
                desc: 'Mirrors Basic Combo (Flat ₹50 OFF) tier lookup',
              },
              {
                id: 'basic-combo-6',
                title: 'Flat ₹1 Off: ₹3 + ₹4 (Bonus)',
                math: '₹7 → ₹6 (Flat ₹1 OFF)',
                desc: 'Optional third pair if you also test ₹3 + ₹4',
              },
            ].map((combo) => (
              <div
                key={combo.id}
                className="rounded-xl border border-white/10 bg-white/[0.025] p-4 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[10px] text-white/50">{combo.id}</span>
                  {!loadingTickets && <TicketStatusPill ticketId={ticketMap[combo.id]} />}
                </div>
                <p className="text-xs font-bold text-white">{combo.title}</p>
                <p className="text-xs font-mono font-bold text-emerald-300">{combo.math}</p>
                <p className="text-[11px] text-white/50">{combo.desc}</p>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
