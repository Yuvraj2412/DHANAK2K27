import { WORKSHOP_PRICE_MAP } from './workshopPrices';
import { parsePriceLabel } from './parsePriceLabel';
import {
  TEST_WORKSHOP_IDS,
  TEST_WORKSHOP_COMBOS,
  TEST_BASIC_COMBO_DISCOUNT,
} from './testingItems';

const WORKSHOP_BY_ID = WORKSHOP_PRICE_MAP;

function roundMoney(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

/**
 * Official Dhanak 2027 Workshop Combos (auto-applied in Cart & TiQR Checkout).
 * Each named combo pairs two specific workshops for a fixed bundle price.
 * Any remaining pair of 2 workshops qualifies for the Basic Combo (flat ₹50 off).
 */
export const WORKSHOP_COMBOS = [
  {
    id: 'space-combo',
    name: 'Space Combo',
    description: 'CubeSat Workshop + LIFTOFF Launch Vehicle Workshop',
    workshopIds: ['cubesat-design', 'launch-vehicle'],
    originalPrice: 698,
    comboPrice: 629,
    savings: 69,
  },
  {
    id: 'uav-combo',
    name: 'UAV Combo',
    description: 'Basic UAV + Advanced UAV Workshop',
    workshopIds: ['basic-uav-tech', 'advance-uav-remote-sensing'],
    originalPrice: 748,
    comboPrice: 649,
    savings: 99,
  },
  {
    id: 'rover-combo',
    name: 'Rover Combo',
    description: 'Vision-Based Rover Autonomy + Autonomous Control (RL)',
    workshopIds: ['rovervision-ai', 'deepspace-rl'],
    originalPrice: 648,
    comboPrice: 599,
    savings: 49,
    closed: true,
  },
];

export const BASIC_COMBO_DISCOUNT = 50;

export function getAuthoritativeWorkshopPrice(workshopId) {
  const w = WORKSHOP_BY_ID[workshopId];
  if (!w) return null;
  return parsePriceLabel(w.price);
}

export function getAuthoritativeItemUnitPrice(item) {
  if (!item) return 0;
  const officialWorkshopPrice = getAuthoritativeWorkshopPrice(item.id);
  if (officialWorkshopPrice !== null) {
    return officialWorkshopPrice;
  }
  if (typeof item.unitPrice === 'number' && Number.isFinite(item.unitPrice)) {
    return item.unitPrice;
  }
  const parsed = parsePriceLabel(item.priceLabel ?? item.price);
  return parsed ?? 0;
}

/**
 * Normalizes line prices and automatically calculates all eligible workshop combo deductions.
 * Applies whenever 2+ qualifying workshops are present together in the cart.
 */
export function calculateCartPricing(items = []) {
  const safeItems = Array.isArray(items) ? items : [];

  const normalizedItems = safeItems.map((item) => {
    const authoritativePrice = getAuthoritativeWorkshopPrice(item?.id);
    if (authoritativePrice !== null) {
      const workshopMeta = WORKSHOP_BY_ID[item.id];
      return {
        ...item,
        kind: item.kind || 'workshop',
        title: item.title || workshopMeta.title,
        priceLabel: workshopMeta.price,
        unitPrice: authoritativePrice,
      };
    }
    const resolvedUnit = getAuthoritativeItemUnitPrice(item);
    return {
      ...item,
      unitPrice:
        typeof item?.unitPrice === 'number' && Number.isFinite(item.unitPrice)
          ? item.unitPrice
          : resolvedUnit,
    };
  });

  const workshopItems = normalizedItems.filter(
    (item) => item && (item.kind === 'workshop' || Boolean(WORKSHOP_BY_ID[item.id]))
  );

  // One registration slot per distinct workshop ID in cart
  const distinctWorkshopMap = new Map();
  for (const wItem of workshopItems) {
    if (!distinctWorkshopMap.has(wItem.id)) {
      distinctWorkshopMap.set(wItem.id, wItem);
    }
  }

  const realRemainingIds = new Set();
  const testRemainingIds = new Set();
  for (const id of distinctWorkshopMap.keys()) {
    if (TEST_WORKSHOP_IDS.has(id)) {
      testRemainingIds.add(id);
    } else {
      realRemainingIds.add(id);
    }
  }

  const appliedCombos = [];

  // 1. Apply exact named brochure combos first for real workshops (skip closed combos)
  for (const combo of WORKSHOP_COMBOS) {
    if (combo.closed) continue;
    if (combo.workshopIds.every((id) => realRemainingIds.has(id))) {
      combo.workshopIds.forEach((id) => realRemainingIds.delete(id));
      appliedCombos.push({
        id: combo.id,
        name: combo.name,
        description: combo.description,
        workshopIds: [...combo.workshopIds],
        originalPrice: combo.originalPrice,
        comboPrice: combo.comboPrice,
        savings: combo.savings,
      });
    }
  }

  // 2. Apply Basic Combo (Flat ₹50 OFF for any remaining pair of 2 real workshops)
  const leftoverRealIds = Array.from(realRemainingIds);
  for (let i = 0; i + 1 < leftoverRealIds.length; i += 2) {
    const idA = leftoverRealIds[i];
    const idB = leftoverRealIds[i + 1];
    const priceA = getAuthoritativeItemUnitPrice(distinctWorkshopMap.get(idA));
    const priceB = getAuthoritativeItemUnitPrice(distinctWorkshopMap.get(idB));
    const pairOriginal = roundMoney(priceA + priceB);
    const savings = Math.min(BASIC_COMBO_DISCOUNT, pairOriginal);
    const titleA = distinctWorkshopMap.get(idA)?.title || idA;
    const titleB = distinctWorkshopMap.get(idB)?.title || idB;

    appliedCombos.push({
      id: `basic-combo-${appliedCombos.length + 1}`,
      name: 'Basic Combo (Any 2 Workshops)',
      description: `${titleA} + ${titleB}`,
      workshopIds: [idA, idB],
      originalPrice: pairOriginal,
      comboPrice: roundMoney(Math.max(0, pairOriginal - savings)),
      savings,
    });
  }

  // 3. Apply isolated Test Named Combo (₹2 + ₹3 -> ₹4) and Test Flat ₹1 OFF (e.g. ₹2 + ₹4 -> ₹5)
  for (const combo of TEST_WORKSHOP_COMBOS) {
    if (combo.workshopIds.every((id) => testRemainingIds.has(id))) {
      combo.workshopIds.forEach((id) => testRemainingIds.delete(id));
      appliedCombos.push({
        id: combo.id,
        name: combo.name,
        description: combo.description,
        workshopIds: [...combo.workshopIds],
        originalPrice: combo.originalPrice,
        comboPrice: combo.comboPrice,
        savings: combo.savings,
      });
    }
  }

  const leftoverTestIds = Array.from(testRemainingIds);
  for (let i = 0; i + 1 < leftoverTestIds.length; i += 2) {
    const idA = leftoverTestIds[i];
    const idB = leftoverTestIds[i + 1];
    const priceA = getAuthoritativeItemUnitPrice(distinctWorkshopMap.get(idA));
    const priceB = getAuthoritativeItemUnitPrice(distinctWorkshopMap.get(idB));
    const pairOriginal = roundMoney(priceA + priceB);
    const savings = Math.min(TEST_BASIC_COMBO_DISCOUNT, pairOriginal);
    const comboPrice = roundMoney(Math.max(0, pairOriginal - savings));
    const titleA = distinctWorkshopMap.get(idA)?.title || idA;
    const titleB = distinctWorkshopMap.get(idB)?.title || idB;

    appliedCombos.push({
      id: `basic-combo-${comboPrice}`,
      name: 'Test Basic Combo (Flat ₹1 OFF)',
      description: `${titleA} + ${titleB}`,
      workshopIds: [idA, idB],
      originalPrice: pairOriginal,
      comboPrice,
      savings,
    });
  }

  const originalSubtotal = roundMoney(
    normalizedItems.reduce((sum, item) => {
      const unit = typeof item?.unitPrice === 'number' ? item.unitPrice : 0;
      const qty = Number(item?.qty) || 1;
      return sum + unit * qty;
    }, 0)
  );

  const totalDiscount = roundMoney(appliedCombos.reduce((sum, c) => sum + c.savings, 0));
  const finalTotal = roundMoney(Math.max(0, originalSubtotal - totalDiscount));

  return {
    normalizedItems,
    hasWorkshops: workshopItems.length > 0,
    originalSubtotal,
    appliedCombos,
    totalDiscount,
    finalTotal,
  };
}

/**
 * Returns a short combo hint banner string for a single workshop detail page.
 */
export function getWorkshopComboHint(workshopId) {
  const named = WORKSHOP_COMBOS.find((c) => c.workshopIds.includes(workshopId));
  if (named?.closed) {
    if (workshopId === 'rovervision-ai') {
      return {
        namedCombo: named,
        partnerId: null,
        partnerTitle: null,
        message: 'Registrations for Vision-Based Rover Autonomy and the Rover Combo are now closed.',
      };
    }
    return {
      namedCombo: null,
      partnerId: null,
      partnerTitle: null,
      message: 'Basic Combo: Get Flat ₹50 off automatically at checkout when you pair any 2 open workshops in your cart.',
    };
  }
  if (named) {
    const partnerId = named.workshopIds.find((id) => id !== workshopId);
    const partnerTitle = WORKSHOP_BY_ID[partnerId]?.title || partnerId;
    return {
      namedCombo: named,
      partnerId,
      partnerTitle,
      message: `${named.name}: ₹${named.comboPrice} total when paired in cart with ${partnerTitle} (Save ₹${named.savings}), or Flat ₹50 off any 2 workshops via Basic Combo.`,
    };
  }
  return {
    namedCombo: null,
    partnerId: null,
    partnerTitle: null,
    message: 'Basic Combo: Get Flat ₹50 off automatically at checkout when you pair any 2 workshops in your cart.',
  };
}
