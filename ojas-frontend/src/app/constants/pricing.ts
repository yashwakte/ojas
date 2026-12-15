import type { DeliveryZone } from '../models/interfaces';

/**
 * Coupon catalog and the fallback free-delivery threshold. Mirrors `OrderPricing.cs` on the
 * backend, which is the authoritative source — this copy only drives the checkout
 * preview shown before an order is placed. A coupon must be explicitly picked by the
 * customer (never auto-applied), and only one can be active at a time.
 */
export interface Coupon {
  code: string;
  title: string;
  discountPercentage: number;
  minCartValue: number;
  /** The most it can take off, in rupees. Absent means no cap. */
  maxDiscount?: number;
  /** Only for an account's first purchase — checkout asks the server whether that is still true. */
  firstOrderOnly?: boolean;
}

/**
 * Agreed with the owner on 2026-12-14. Packs sell for ₹25–115, so the old SAVE5 at ₹1,000 and
 * SAVE10 at ₹2,000 needed sixteen packs or more and nobody could reach them. WELCOME10 is the
 * hook for a first-time visitor from an ad; SAVE5 rewards a basket past the furthest band's
 * free-delivery line.
 */
export const COUPONS: readonly Coupon[] = [
  {
    code: 'WELCOME10',
    title: '10% off your first order',
    discountPercentage: 10,
    minCartValue: 199,
    maxDiscount: 50,
    firstOrderOnly: true,
  },
  { code: 'SAVE5', title: 'Flat 5% Off', discountPercentage: 5, minCartValue: 599 },
];

/** Only for a shop still priced per km or by pincode. Delivery bands carry their own threshold,
 * which arrives with every quote as `freeDeliveryAbove`. */
export const FREE_DELIVERY_CART_THRESHOLD = 500;

/** The most a Pay-on-Delivery order may come to — mirrors `OrderPricing.MaxCashOnDeliveryTotal`. */
export const MAX_CASH_ON_DELIVERY_TOTAL = 1000;

/** What a coupon says it does, in one line: "10% off items, up to ₹50 · orders of ₹199 or more".
 * Always "off items": a coupon never discounts delivery (owner's rule, 2026-12-16). */
export function couponTerms(coupon: Coupon): string {
  const cap = coupon.maxDiscount ? `, up to ₹${coupon.maxDiscount}` : '';
  return `${coupon.discountPercentage}% off items${cap} · orders of ₹${coupon.minCartValue} or more`;
}

/**
 * Rounds an amount to the paise. Every money figure derived from arithmetic goes through this:
 * summing and subtracting floats leaves noise that reaches the customer verbatim otherwise —
 * "Add ₹24.30000000000001 more to get FREE delivery" is what prompted this existing.
 *
 * It also matters beyond display. A difference that should be exactly zero can land at
 * 0.0000000001, which is enough to read as "you owe more" and ask a customer to pay for nothing.
 */
export function roundMoney(amount: number): number {
  return Number(amount.toFixed(2));
}

/** The discount on the ITEMS subtotal - never pass a total that includes delivery. The owner's rule
 * (2026-12-16): an offer comes off the items only; delivery is charged in full on top. Mirrors
 * OrderPricing.ApplyCoupon, which is the authority. */
export function calculateCouponDiscount(
  coupon: Coupon | null,
  subtotal: number,
): { percentage: number; amount: number } {
  if (!coupon || subtotal < coupon.minCartValue) return { percentage: 0, amount: 0 };
  const amount = roundMoney((subtotal * coupon.discountPercentage) / 100);
  return {
    percentage: coupon.discountPercentage,
    amount: coupon.maxDiscount ? Math.min(amount, coupon.maxDiscount) : amount,
  };
}

/**
 * Whether the basket has reached the free-delivery line for where it is going. The line belongs to
 * the quote (a nearby band is waived sooner than a far one); without a quote yet, the fallback
 * threshold stands in. Mirrors `DeliveryQuote.ChargeFor`.
 */
export function qualifiesForFreeDelivery(
  subtotal: number,
  threshold: number = FREE_DELIVERY_CART_THRESHOLD,
): boolean {
  return subtotal >= threshold;
}

/**
 * The "add ₹X more and delivery is free" line, or null when there is nothing to say.
 *
 * There are two entirely separate ways delivery ends up free on Ojas, and the nudge is only ever
 * about one of them. The cart-value threshold above waives a charge; the *distance* rules waive it
 * too, for anyone inside the free radius (and will waive it for everyone once that radius is set
 * to cover the whole delivery area). Offering to unlock something a customer already has reads as
 * a shop that doesn't know its own prices — and it invites them to spend more for nothing, which
 * is worse than merely wrong.
 *
 * So the nudge needs both halves: a cart below the threshold *and* a quoted delivery charge there
 * is actually something to remove. Kept here rather than in each page so the cart, the checkout
 * and the order-edit screen cannot drift apart on it.
 *
 * @param quotedDeliveryCharge what delivery costs for this address before any waiver — the
 * server's quote, not the post-threshold figure, which would make this always-zero and the nudge
 * never appear at all.
 * @param threshold the quote's own `freeDeliveryAbove`.
 */
export function freeDeliveryNudgeFor(
  subtotal: number,
  quotedDeliveryCharge: number,
  threshold: number = FREE_DELIVERY_CART_THRESHOLD,
): string | null {
  if (subtotal === 0 || qualifiesForFreeDelivery(subtotal, threshold)) return null;
  if (quotedDeliveryCharge <= 0) return null;

  const shortfall = roundMoney(threshold - subtotal);
  return `Add ₹${shortfall.toFixed(2)} more to get FREE delivery`;
}

/** The shop's delivery bands, nearest first - empty when it is not priced by band. */
export function deliveryBands(config: { zones?: DeliveryZone[] | null } | null | undefined): DeliveryZone[] {
  return [...(config?.zones ?? [])].sort((a, b) => a.upToKm - b.upToKm);
}

/**
 * The smallest basket that gets free delivery anywhere: the nearest band's line, or the fallback
 * threshold when the shop is not priced by band. For copy that can't know the customer's address -
 * always say "from" with it, since a further band's line is higher.
 */
export function lowestFreeDeliveryThreshold(
  config: { zones?: DeliveryZone[] | null } | null | undefined,
): number {
  const bands = deliveryBands(config);
  return bands.length ? Math.min(...bands.map((b) => b.freeAbove)) : FREE_DELIVERY_CART_THRESHOLD;
}
