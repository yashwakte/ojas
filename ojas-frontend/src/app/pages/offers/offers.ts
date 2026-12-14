import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import {
  COUPONS,
  Coupon,
  MAX_CASH_ON_DELIVERY_TOTAL,
  calculateCouponDiscount,
  deliveryBands,
  lowestFreeDeliveryThreshold,
  roundMoney,
} from '../../constants/pricing';
import { CartService } from '../../services/cart.service';
import { DeliveryChargesService } from '../../services/delivery-charges.service';
import { DeliveryAddressService } from '../../services/delivery-address.service';

interface CouponOffer {
  coupon: Coupon;
  /** What the coupon is worth on an order that only just qualifies. A rupee figure is what a
   * shopper compares, not a percentage. */
  savingAtMinimum: number;
  qualifies: boolean;
  /** How much more the cart needs, when there is a cart and it is not there yet. */
  shortfall: number | null;
}

/**
 * The offers the shop actually runs. Everything on it is read from `constants/pricing.ts` - the
 * same catalogue the checkout's coupon picker uses, which mirrors `OrderPricing.cs` on the server -
 * so this page cannot advertise a coupon, a minimum or a percentage that checkout would not honour.
 */
@Component({
  selector: 'app-offers',
  imports: [DecimalPipe, RouterLink, MatIconModule],
  templateUrl: './offers.html',
  styleUrl: './offers.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Offers {
  private readonly cart = inject(CartService);
  private readonly deliveryCharges = inject(DeliveryChargesService);
  private readonly deliveryAddress = inject(DeliveryAddressService);

  readonly cartTotal = this.cart.totalAmount;
  readonly maxCashOnDeliveryTotal = MAX_CASH_ON_DELIVERY_TOTAL;

  /** Delivery is priced by distance band; each band has its own free-delivery line. */
  readonly bands = computed(() => deliveryBands(this.deliveryCharges.config()));

  /** The line for the address the customer is shopping against, when they have picked one. */
  private readonly ownThreshold = computed(() => this.deliveryAddress.quote()?.freeDeliveryAbove ?? null);
  readonly knowsAddress = computed(() => this.ownThreshold() !== null);

  /** Their own address's line when known; otherwise the nearest band's, which is the lowest. */
  readonly freeDeliveryThreshold = computed(
    () => this.ownThreshold() ?? lowestFreeDeliveryThreshold(this.deliveryCharges.config()),
  );

  readonly couponOffers = computed<CouponOffer[]>(() => {
    const total = this.cartTotal();
    return COUPONS.map((coupon) => ({
      coupon,
      savingAtMinimum: calculateCouponDiscount(coupon, coupon.minCartValue).amount,
      qualifies: total >= coupon.minCartValue,
      shortfall: total > 0 && total < coupon.minCartValue ? roundMoney(coupon.minCartValue - total) : null,
    }));
  });

  /** Only said for a known address: "your cart qualifies" against the nearest band's line would
   * be untrue for a customer further away. */
  readonly qualifiesForFreeDelivery = computed(
    () => this.knowsAddress() && this.cartTotal() >= this.freeDeliveryThreshold(),
  );

  readonly freeDeliveryShortfall = computed(() => {
    const total = this.cartTotal();
    const threshold = this.freeDeliveryThreshold();
    return this.knowsAddress() && total > 0 && total < threshold ? roundMoney(threshold - total) : null;
  });
}
