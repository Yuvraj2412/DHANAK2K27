/**
 * Payment & Checkout Testing Sandbox Catalog
 *
 * Isolated ₹1–₹4 items for verifying TiQR live payments, merch delivery locking,
 * named workshop combos (₹2 + ₹3 -> ₹4), and flat ₹1 off basic combos (₹2 + ₹4 -> ₹5)
 * without ever colliding with real Dhanak 2027 workshops or merchandise.
 */

export const TEST_MERCH_ITEM = {
  id: 'test-merch',
  key: 'merch:test-merch:TEST',
  kind: 'merch',
  title: 'Test Merch Item',
  subtitle: 'Sandbox merch item for verifying ₹1 checkout & delivery add-on',
  price: 1,
  priceLabel: '₹1',
  accentColor: '#FF6B00',
};

export const TEST_DELIVERY_ITEM = {
  id: 'test-delivery',
  key: 'test-delivery',
  kind: 'addon',
  title: 'Test Merch Delivery',
  subtitle: 'Sandbox shipping add-on paired with Test Merch (₹1 + ₹1.5 = ₹2.5)',
  price: 1.5,
  priceLabel: '₹1.5',
  accentColor: '#FFB800',
};

export const TEST_WORKSHOPS = [
  {
    id: 'test-ws-2',
    key: 'test-ws-2',
    kind: 'workshop',
    title: 'Test Workshop A (₹2)',
    subtitle: 'Pair with ₹3 for Named Combo (₹4) or with ₹4 for Flat ₹1 Off (₹5)',
    price: 2,
    priceLabel: '₹2',
    accentColor: '#FF6B00',
  },
  {
    id: 'test-ws-3',
    key: 'test-ws-3',
    kind: 'workshop',
    title: 'Test Workshop B (₹3)',
    subtitle: 'Pair with ₹2 for Named Test Combo (₹4 instead of ₹5)',
    price: 3,
    priceLabel: '₹3',
    accentColor: '#FF8C00',
  },
  {
    id: 'test-ws-4',
    key: 'test-ws-4',
    kind: 'workshop',
    title: 'Test Workshop C (₹4)',
    subtitle: 'Pair with ₹2 for Flat ₹1 Off Basic Combo (₹5 instead of ₹6)',
    price: 4,
    priceLabel: '₹4',
    accentColor: '#FFB800',
  },
];

export const TEST_WORKSHOP_IDS = new Set(TEST_WORKSHOPS.map((w) => w.id));

export const TEST_WORKSHOP_COMBOS = [
  {
    id: 'test-combo',
    name: 'Test Named Combo (₹2 + ₹3)',
    description: 'Test Workshop A (₹2) + Test Workshop B (₹3)',
    workshopIds: ['test-ws-2', 'test-ws-3'],
    originalPrice: 5,
    comboPrice: 4,
    savings: 1,
  },
];

export const TEST_BASIC_COMBO_DISCOUNT = 1;

export const TEST_CATALOG_META = {
  'test-merch': {
    title: TEST_MERCH_ITEM.title,
    subtitle: TEST_MERCH_ITEM.subtitle,
  },
  'test-delivery': {
    title: TEST_DELIVERY_ITEM.title,
    subtitle: TEST_DELIVERY_ITEM.subtitle,
  },
  'test-ws-2': {
    title: 'Test Workshop A (₹2)',
    subtitle: 'Payment Testing Sandbox Workshop',
  },
  'test-ws-3': {
    title: 'Test Workshop B (₹3)',
    subtitle: 'Payment Testing Sandbox Workshop',
  },
  'test-ws-4': {
    title: 'Test Workshop C (₹4)',
    subtitle: 'Payment Testing Sandbox Workshop',
  },
  'test-combo': {
    title: 'Test Named Combo (₹2 + ₹3)',
    subtitle: 'Test Workshop A (₹2) + Test Workshop B (₹3)',
  },
  'basic-combo-5': {
    title: 'Test Basic Combo (Flat ₹1 OFF)',
    subtitle: 'Test Workshop A (₹2) + Test Workshop C (₹4)',
  },
  'basic-combo-6': {
    title: 'Test Basic Combo (Flat ₹1 OFF)',
    subtitle: 'Test Workshop B (₹3) + Test Workshop C (₹4)',
  },
};

export function isTestItemId(id) {
  const s = String(id || '').trim();
  return s.startsWith('test-') || s === 'basic-combo-5' || s === 'basic-combo-6';
}
