import { Component, OnInit, signal, computed, effect, inject, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { DecimalPipe } from '@angular/common';
import { MatIconModule } from '@angular/material/icon';
import { QuantitySheet } from '../../components/quantity-sheet/quantity-sheet';
import { CartService } from '../../services/cart.service';
import { CheckoutService } from '../../services/checkout.service';
import { AuthService } from '../../services/auth.service';
import { DeliveryAddressService } from '../../services/delivery-address.service';
import { DeliveryChargesService } from '../../services/delivery-charges.service';
import { Product, deliveryBetweenLabel, effectivePrice } from '../../models/interfaces';
import {
  FREE_DELIVERY_CART_THRESHOLD,
  freeDeliveryNudgeFor,
  lowestFreeDeliveryThreshold,
  qualifiesForFreeDelivery,
  roundMoney,
} from '../../constants/pricing';
import { RETURN_WINDOW_DAYS } from '../../constants/business';
import { thumbnailPackShot } from '../../constants/pack-shots';

@Component({
  selector: 'app-cart',
  imports: [RouterLink, MatIconModule, DecimalPipe, QuantitySheet],
  templateUrl: './cart.html',
  styleUrl: './cart.scss',
})
export class Cart implements OnInit {
  /** Cart rows are small; they load the card-sized pack shot. */
  thumbnail = thumbnailPackShot;

  /** Exposed to the template so each line shows what it will actually be billed at. */
  effectivePrice = effectivePrice;

  /** Computed once per render rather than per line: every item in the basket ships together, so
   * thirteen identical date strings would be thirteen identical calculations. */
  readonly deliveryWindowLabel = deliveryBetweenLabel();

  /** Read from the shared constant rather than typed into the template, so this promise and the
   * Refunds and Cancellations page can never state two different windows. */
  readonly returnWindowDays = RETURN_WINDOW_DAYS;

  /** What the discount is worth in rupees, which is what a shopper actually compares. Null when
   * there is no discount, so the line simply isn't drawn rather than showing "₹0 Off". */
  savingOn(product: Product): number | null {
    const saved = roundMoney(product.price - effectivePrice(product));
    return saved > 0 ? saved : null;
  }

  /** The line whose quantity sheet is open, if any. Held by product id rather than by index so
   * removing another line while it is open can't hand the sheet a different product. */
  readonly quantitySheetFor = signal<string | null>(null);

  readonly quantitySheetItem = computed(() => {
    const id = this.quantitySheetFor();
    return id ? (this.cartService.items().find((i) => i.product.id === id) ?? null) : null;
  });

  openQuantitySheet(productId: string): void {
    this.quantitySheetFor.set(productId);
  }

  closeQuantitySheet(): void {
    this.quantitySheetFor.set(null);
  }

  setQuantity(productId: string, quantity: number): void {
    this.cartService.updateQuantity(productId, quantity);
    this.closeQuantitySheet();
  }

  selectedIds = signal<Set<string>>(new Set<string>());

  /** Lines the selection has already made up its mind about. A line that turns up after the page
   * opened - the customer's cart arriving from the server a moment later, on a device they have
   * not used before - starts ticked, like everything that was there on arrival. One the customer
   * has unticked stays unticked. */
  private readonly seenIds = new Set<string>();

  selectedCount = computed(
    () => this.cartService.items().filter((i) => this.selectedIds().has(i.product.id)).length,
  );

  selectedTotal = computed(() =>
    roundMoney(
      this.cartService
        .items()
        .filter((i) => this.selectedIds().has(i.product.id))
        .reduce((sum, i) => sum + effectivePrice(i.product) * i.quantity, 0),
    ),
  );

  // --- Delivery, live: the address the customer is shopping against (picked in the header, at a
  // previous checkout, or on a product page) is priced here too, so the cart's total is the real
  // one and the free-delivery line is named before checkout rather than discovered there.
  readonly deliveryAddress = inject(DeliveryAddressService);
  private readonly deliveryCharges = inject(DeliveryChargesService);

  /** Delivery for the selected items to the chosen address, after the free-delivery waiver - null
   * while there is no quote (no address yet, still asking, or outside the area). */
  readonly deliveryCharge = computed<number | null>(() => {
    const quote = this.deliveryAddress.quote();
    if (!quote || !quote.isServiceable || this.deliveryAddress.quoteLoading()) return null;
    const freeAbove = quote.freeDeliveryAbove ?? FREE_DELIVERY_CART_THRESHOLD;
    return qualifiesForFreeDelivery(this.selectedTotal(), freeAbove) ? 0 : quote.charge;
  });

  readonly grandTotal = computed(() => roundMoney(this.selectedTotal() + (this.deliveryCharge() ?? 0)));

  readonly freeDeliveryNudge = computed(() => {
    const quote = this.deliveryAddress.quote();
    if (!quote?.isServiceable || this.selectedCount() === 0) return null;
    return freeDeliveryNudgeFor(
      this.selectedTotal(),
      quote.charge,
      quote.freeDeliveryAbove ?? FREE_DELIVERY_CART_THRESHOLD,
    );
  });

  /** For a customer with no address yet: the nearest band's line, always said as "from". */
  readonly freeDeliveryFrom = computed(() => lowestFreeDeliveryThreshold(this.deliveryCharges.config()));

  allSelected = computed(
    () =>
      this.cartService.items().length > 0 &&
      this.cartService.items().every((i) => this.selectedIds().has(i.product.id)),
  );

  constructor(
    public cartService: CartService,
    public auth: AuthService,
    private checkoutService: CheckoutService,
    private router: Router,
  ) {
    effect(() => {
      const arrived = this.cartService
        .items()
        .map((i) => i.product.id)
        .filter((id) => !this.seenIds.has(id));
      if (arrived.length === 0) return;

      arrived.forEach((id) => this.seenIds.add(id));
      untracked(() => this.selectedIds.update((ids) => new Set([...ids, ...arrived])));
    });
  }

  ngOnInit(): void {
    this.cartService.items().forEach((i) => this.seenIds.add(i.product.id));
    this.selectedIds.set(new Set(this.cartService.items().map((i) => i.product.id)));
  }

  isSelected(id: string): boolean {
    return this.selectedIds().has(id);
  }

  toggleSelection(id: string, event: Event): void {
    const checked = (event.target as HTMLInputElement).checked;
    const set = new Set(this.selectedIds());
    checked ? set.add(id) : set.delete(id);
    this.selectedIds.set(set);
  }

  toggleAll(event: Event): void {
    const checked = (event.target as HTMLInputElement).checked;
    this.selectedIds.set(
      checked ? new Set(this.cartService.items().map((i) => i.product.id)) : new Set<string>(),
    );
  }

  increaseQty(productId: string, currentQty: number): void {
    this.cartService.updateQuantity(productId, currentQty + 1);
  }

  decreaseQty(productId: string, currentQty: number): void {
    this.cartService.updateQuantity(productId, currentQty - 1);
  }

  removeItem(productId: string): void {
    this.cartService.removeFromCart(productId);
    const set = new Set(this.selectedIds());
    set.delete(productId);
    this.selectedIds.set(set);
  }

  proceedToCheckout(): void {
    const selectedItems = this.cartService
      .items()
      .filter((i) => this.selectedIds().has(i.product.id))
      .map((i) => ({ product: i.product, quantity: i.quantity }));
    if (selectedItems.length === 0) return;
    this.checkoutService.mergeItems(selectedItems);
    this.router.navigate(['/checkout']);
  }
}
