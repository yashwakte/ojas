import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  signal,
  computed,
  effect,
} from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { Router } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { CartService } from '../../services/cart.service';
import { CheckoutService } from '../../services/checkout.service';
import { OrderService } from '../../services/order.service';
import { CashfreeCheckoutService } from '../../services/cashfree-checkout.service';
import { WalletService } from '../../services/wallet.service';
import { ProductService } from '../../services/product.service';
import { AuthService } from '../../services/auth.service';
import { UserService } from '../../services/user.service';
import { DeliveryChargesService } from '../../services/delivery-charges.service';
import { DeliveryAddressService } from '../../services/delivery-address.service';
import {
  PhoneSignInResponse,
  PlaceOrderRequest,
  SavedAddress,
  UserProfileResponse,
  effectivePrice,
} from '../../models/interfaces';
import { CouponPicker } from '../../components/coupon-picker/coupon-picker';
import { PhoneSignIn } from '../../components/phone-signin/phone-signin';
import { ContactVerifySheet } from '../../components/contact-verify-sheet/contact-verify-sheet';
import { QuickAddress, QuickAddressValue } from '../../components/quick-address/quick-address';
import {
  calculateCouponDiscount,
  freeDeliveryNudgeFor,
  qualifiesForFreeDelivery,
  roundMoney,
  COUPONS,
  Coupon,
  FREE_DELIVERY_CART_THRESHOLD,
  MAX_CASH_ON_DELIVERY_TOTAL,
} from '../../constants/pricing';
import { thumbnailPackShot } from '../../constants/pack-shots';
import { DigitsOnlyDirective } from '../../directives/digits-only.directive';

export type CheckoutPaymentMethod = 'Online' | 'COD';

const PHONE_PATTERN = /^\d{10}$/;

/**
 * Checkout, ordered for the customer who arrived from an ad and wants to be done in a minute.
 *
 * 1. **Where to deliver** - first, for everyone, guests included. It is the one thing that decides
 *    the price, so the delivery fee and the total are on screen before anything is asked of them.
 *    A pin and a flat number; the map fills in the rest.
 * 2. **Verify your mobile** - guests only. The number is the account; a returning number is signed
 *    straight in, a new one is asked for a name and an email.
 * 3. **Pay** - online, or on delivery for a smaller order.
 *
 * Restructured on 2026-12-14. It used to open on the text code, then a password, then seven address
 * fields and a map, and only then say what delivery cost - and nobody had ever finished it.
 */
@Component({
  selector: 'app-checkout',
  imports: [
    DigitsOnlyDirective,
    FormsModule,
    MatIconModule,
    CouponPicker,
    DecimalPipe,
    PhoneSignIn,
    ContactVerifySheet,
    QuickAddress,
  ],
  templateUrl: './checkout.html',
  styleUrl: './checkout.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(window:pageshow)': 'onPageShow()' },
})
export class Checkout implements OnInit {
  // --- Contact: the account's own, shown as one line, editable for an order going to someone else.
  readonly fullName = signal('');
  readonly phone = signal('');
  readonly editingContact = signal(false);

  readonly notes = signal('');
  readonly notesOpen = signal(false);

  // --- Where it goes.
  /** The address this order will be delivered to. */
  readonly address = signal<SavedAddress | null>(null);
  /** The quick address form is open - nothing chosen yet, or the customer asked to change it. */
  readonly addingAddress = signal(false);
  readonly savedAddresses = signal<SavedAddress[]>([]);

  /** Saved addresses other than the chosen one - offered as one-tap alternatives. */
  readonly otherSavedAddresses = computed(() =>
    this.savedAddresses().filter((a) => !this.sameAddress(a, this.address())),
  );

  readonly loading = signal(false);
  readonly errorMsg = signal('');

  /** Whether the account's email has been confirmed - null until the profile has said. Drives
   * the "Verify email" offer on the account strip; verifying is optional and never blocks paying. */
  readonly emailVerified = signal<boolean | null>(null);
  readonly verifyEmailOpen = signal(false);
  /** Set for the moment right after a guest verifies their number here, to say what happened. */
  readonly signedInNote = signal<'created' | 'returning' | null>(null);

  // --- How they pay.
  readonly paymentMethod = signal<CheckoutPaymentMethod>('Online');
  readonly maxCashOnDeliveryTotal = MAX_CASH_ON_DELIVERY_TOTAL;

  /** Applied by default; unticking saves the credit for a later order. */
  readonly useWallet = signal(true);

  readonly deliveryCharge = signal(0);
  readonly deliveryDistanceKm = signal<number | null>(null);
  readonly deliveryLoading = signal(false);
  /** The basket value at which this address's delivery is waived - it comes with the quote. */
  readonly freeDeliveryAbove = signal(FREE_DELIVERY_CART_THRESHOLD);
  /** Set when the chosen address falls outside the serviceable radius. */
  readonly outOfServiceArea = signal(false);
  readonly maxRadiusKm = signal(0);

  /** Exposed to the template so each line shows what it will actually be billed at. */
  readonly effectivePrice = effectivePrice;

  /** Summary rows are thumbnails; they load the card-sized pack shot. */
  readonly thumbnail = thumbnailPackShot;

  readonly totalAmount = computed(() =>
    roundMoney(
      this.checkoutService.items().reduce((sum, i) => sum + effectivePrice(i.product) * i.quantity, 0),
    ),
  );

  /** Whether first-order offers still apply. A guest is assumed new until their number says
   * otherwise; the server re-checks when the order is placed either way. */
  readonly firstOrder = signal(true);

  readonly coupons = computed<readonly Coupon[]>(() =>
    COUPONS.filter((c) => !c.firstOrderOnly || this.firstOrder()),
  );
  /** The coupon code the customer picked from the popup below — never auto-applied. */
  readonly appliedCouponCode = signal<string | null>(null);
  readonly couponPickerOpen = signal(false);

  readonly appliedCoupon = computed<Coupon | null>(
    () => this.coupons().find((c) => c.code === this.appliedCouponCode()) ?? null,
  );

  readonly discount = computed(() =>
    calculateCouponDiscount(this.appliedCoupon(), this.totalAmount()),
  );

  /** The distance-based quote from the server, waived once the basket clears this address's own
   * free-delivery line — automatic, unlike the coupon discount above. */
  readonly effectiveDeliveryCharge = computed(() =>
    qualifiesForFreeDelivery(this.totalAmount(), this.freeDeliveryAbove()) ? 0 : this.deliveryCharge(),
  );

  readonly grandTotal = computed(() =>
    roundMoney(this.totalAmount() - this.discount().amount + this.effectiveDeliveryCharge()),
  );

  readonly cashOnDeliveryAvailable = computed(() => this.grandTotal() <= MAX_CASH_ON_DELIVERY_TOTAL);
  readonly payingOnDelivery = computed(() => this.paymentMethod() === 'COD');

  /** How much of this order the balance actually covers — the rest goes to the gateway. Wallet
   * credit is for online payment only: the rider collects one clear amount at the door. */
  readonly walletApplied = computed(() =>
    this.useWallet() && !this.payingOnDelivery()
      ? roundMoney(Math.min(this.wallet.balance(), this.grandTotal()))
      : 0,
  );

  readonly amountDueOnline = computed(() => roundMoney(this.grandTotal() - this.walletApplied()));

  /** "Add ₹X more for free delivery" — measured against the *quoted* charge, so a customer whose
   * delivery is already free is never asked to spend more for it. See freeDeliveryNudgeFor. */
  readonly freeDeliveryNudge = computed(() =>
    freeDeliveryNudgeFor(this.totalAmount(), this.deliveryCharge(), this.freeDeliveryAbove()),
  );

  readonly contactComplete = computed(
    () => this.fullName().trim().length >= 2 && PHONE_PATTERN.test(this.phone().trim()),
  );

  readonly canPlaceOrder = computed(() => {
    const address = this.address();
    return (
      !this.loading() &&
      !!address &&
      !this.addingAddress() &&
      !this.isUnsetPin(address) &&
      !this.outOfServiceArea() &&
      this.contactComplete()
    );
  });

  constructor(
    private cartService: CartService,
    public checkoutService: CheckoutService,
    private orderService: OrderService,
    private cashfreeCheckout: CashfreeCheckoutService,
    private productService: ProductService,
    public auth: AuthService,
    private userService: UserService,
    private deliveryChargesService: DeliveryChargesService,
    private deliveryAddress: DeliveryAddressService,
    public wallet: WalletService,
    private router: Router,
  ) {
    // A coupon that stops applying - the basket fell below its minimum, or the account turned out
    // not to be new - is dropped rather than left showing a saving the order will not get.
    effect(() => {
      const code = this.appliedCouponCode();
      const coupon = this.appliedCoupon();
      if (code && (!coupon || this.totalAmount() < coupon.minCartValue)) {
        this.appliedCouponCode.set(null);
      }
    });

    // Pay on delivery stops being offered past the cap; a basket that grows past it goes back to
    // online rather than leaving a choice selected that the server will refuse.
    effect(() => {
      if (this.paymentMethod() === 'COD' && !this.cashOnDeliveryAvailable()) {
        this.paymentMethod.set('Online');
      }
    });

    // Nothing to check out - but decided only once the selection has actually arrived. On a
    // device the customer has not used before it comes from the server a moment after the page
    // opens, and judging the empty list before then sent them away from a checkout that was about
    // to fill. Checked once per visit: emptying the list on this page is handled where it happens.
    effect(() => {
      const pending = this.arrivalCheckPending();
      const ready = this.checkoutService.ready();
      const empty = this.checkoutService.items().length === 0;
      if (!pending || !ready) return;

      this.arrivalCheckPending.set(false);
      if (empty) this.router.navigate(['/products']);
    });
  }

  /** Set by ngOnInit once this visit is a real checkout, and cleared by the first arrival check. */
  private readonly arrivalCheckPending = signal(false);

  ngOnInit(): void {
    // Back from the payment page without paying, on a browser that rebuilt the app rather than
    // restoring it from cache. The order exists and is unpaid, so it is dealt with there.
    const awaiting = this.cashfreeCheckout.awaitingPayment();
    if (awaiting) {
      this.goToUnfinishedOrder(awaiting);
      return;
    }

    // Whatever they were already shopping against - the charge quoted on the product page is the
    // one they pay. With nothing picked yet, the address form is the first thing on the page.
    const browsing = this.deliveryAddress.selected();
    if (browsing) this.setAddress(browsing);
    else this.addingAddress.set(true);

    if (this.auth.isLoggedIn()) this.loadAccount();

    // Redirect if nothing to checkout - once the selection is known; see the arrival check in
    // the constructor.
    this.arrivalCheckPending.set(true);
  }

  /**
   * Everything checkout needs from the account: the wallet balance, the saved addresses, whether
   * the email is confirmed and whether first-order offers still apply. Run on arrival for a
   * signed-in customer, and again the moment a guest verifies their number here - which may have
   * opened an account that already has addresses, orders and credit on it.
   */
  private loadAccount(afterSignIn = false): void {
    // Balance drives the payment summary below, so it's needed before they can pay.
    this.wallet.load().subscribe({ error: () => {} });

    const user = this.auth.user();
    this.fullName.set(user?.fullName ?? '');
    this.phone.set(this.address()?.phone || user?.phone || '');

    this.orderService.getOfferEligibility().subscribe({
      next: (res) => this.firstOrder.set(res.firstOrder),
      error: () => {},
    });

    this.userService.getProfile().subscribe({
      next: (profile) => this.applyProfile(profile, afterSignIn),
      error: () => {},
    });
  }

  private applyProfile(profile: UserProfileResponse, afterSignIn: boolean): void {
    this.emailVerified.set(profile.isEmailVerified);
    const saved = profile.savedAddresses ?? [];
    this.savedAddresses.set(saved);

    const current = this.address();
    if (current) {
      // Prefer the account's own copy, which carries the label it is saved under.
      const match = saved.find((a) => this.sameAddress(a, current));
      if (match) {
        this.setAddress(match);
      } else if (afterSignIn && !this.sameAddress(this.deliveryAddress.selected(), current)) {
        // Typed here as a guest, by someone whose account already had an address on this device -
        // so signing in did not carry it over. It is still the one they want this order sent to,
        // and the one they will want next time.
        this.saveToAccount(current);
      }
      return;
    }

    const match = saved.find((a) => a.isDefault) ?? saved[0];
    if (match) this.setAddress(match);
    else this.addingAddress.set(true);
  }

  /** The guest step is done: the number is verified and the customer is signed in - into the
   * account it already had, or one made just now. Payment opens on the same page. */
  onSignedIn(res: PhoneSignInResponse): void {
    this.signedInNote.set(res.isNewAccount ? 'created' : 'returning');
    this.emailVerified.set(res.emailVerified);
    this.loadAccount(true);
    setTimeout(() =>
      document
        .querySelector('.checkout-page .pay-step')
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
    );
  }

  onEmailVerified(profile: UserProfileResponse): void {
    this.emailVerified.set(profile.isEmailVerified);
  }

  // --- Address --------------------------------------------------------------------------------

  /** The quick form's answer. Kept on this device for a guest (it moves into the account when they
   * sign in) and saved to the account straight away for everyone else - there is no "save this
   * address?" question, because the answer is always yes. */
  onAddressEntered(value: QuickAddressValue): void {
    const address: SavedAddress = {
      label: 'Home',
      phone: this.phone().trim() || this.auth.user()?.phone || '',
      fullAddress: value.fullAddress,
      latitude: value.latitude,
      longitude: value.longitude,
      isDefault: this.savedAddresses().length === 0,
    };

    this.setAddress(address);
    if (this.auth.isLoggedIn()) this.saveToAccount(address);
    else this.deliveryAddress.select(address);
  }

  chooseSaved(address: SavedAddress): void {
    if (this.isUnsetPin(address)) return;
    this.setAddress(address);
    this.deliveryAddress.select(address);
  }

  changeAddress(): void {
    this.errorMsg.set('');
    this.addingAddress.set(true);
  }

  /** Back out of the form - only offered when there is an address to go back to. Its price comes
   * back with it, in place of whatever spot the pin was being tried at. */
  cancelAddressChange(): void {
    if (!this.address()) return;
    this.addingAddress.set(false);
    this.updateDeliveryEstimate();
  }

  /**
   * The pin came to rest while the address is still being placed. Delivery is priced for that spot
   * straight away, so the fee and the total are on screen while the customer is still dragging the
   * map and typing their flat number - not only after "Deliver here".
   */
  onPinMoved(pin: { lat: number; lng: number }): void {
    if (!this.addingAddress()) return;
    this.quoteDelivery(pin.lat, pin.lng, null);
  }

  private setAddress(address: SavedAddress): void {
    this.address.set(address);
    this.addingAddress.set(false);
    // The address's own contact first (an office someone else answers at), then the account's.
    const phone = address.phone || this.auth.user()?.phone;
    if (phone) this.phone.set(phone);
    this.updateDeliveryEstimate();
  }

  private saveToAccount(address: SavedAddress): void {
    const phone = address.phone || this.auth.user()?.phone || '';
    this.userService
      .saveAddress({
        label: address.label,
        phone,
        fullAddress: address.fullAddress,
        latitude: address.latitude,
        longitude: address.longitude,
        isDefault: this.savedAddresses().length === 0,
      })
      .subscribe({
        next: (res) => {
          // Stored under the label the server chose - "Home 2" beside an existing "Home".
          const stored: SavedAddress = {
            ...address,
            phone,
            label: res?.label || address.label,
            isDefault: this.savedAddresses().length === 0,
          };
          this.savedAddresses.update((list) => [...list, stored]);
          if (this.sameAddress(this.address(), stored)) this.address.set(stored);
          this.deliveryAddress.select(stored);
        },
        // Not saved is not fatal: the order carries its own copy of the address.
        error: () => this.deliveryAddress.select(address),
      });
  }

  sameAddress(a: SavedAddress | null | undefined, b: SavedAddress | null | undefined): boolean {
    return (
      !!a &&
      !!b &&
      a.fullAddress === b.fullAddress &&
      a.latitude === b.latitude &&
      a.longitude === b.longitude
    );
  }

  isUnsetPin(addr: SavedAddress): boolean {
    return addr.latitude === 0 && addr.longitude === 0;
  }

  /** Counts quote requests, so an answer that arrives after a newer question is thrown away - a pin
   * dragged across town must end on the price for where it stopped, not wherever answered last. */
  private quoteSeq = 0;

  private updateDeliveryEstimate(): void {
    const address = this.address();
    if (!address || this.isUnsetPin(address)) {
      this.quoteSeq++;
      this.deliveryCharge.set(0);
      this.deliveryDistanceKm.set(null);
      this.outOfServiceArea.set(false);
      this.deliveryLoading.set(false);
      return;
    }

    // Priced the same way the order will be - by pincode, server-side, where the shop uses them.
    this.quoteDelivery(
      address.latitude,
      address.longitude,
      DeliveryChargesService.pincodeFrom(address.fullAddress),
    );
  }

  private quoteDelivery(latitude: number, longitude: number, pincode: string | null): void {
    const seq = ++this.quoteSeq;
    this.deliveryLoading.set(true);
    this.deliveryChargesService
      .previewCharge(latitude, longitude, pincode)
      .subscribe({
        next: (result) => {
          if (seq !== this.quoteSeq) return;
          this.deliveryCharge.set(result.charge);
          this.deliveryDistanceKm.set(result.distanceKm);
          this.freeDeliveryAbove.set(result.freeDeliveryAbove ?? FREE_DELIVERY_CART_THRESHOLD);
          this.outOfServiceArea.set(!result.isServiceable);
          this.maxRadiusKm.set(result.maxRadiusKm);
          this.deliveryLoading.set(false);
        },
        error: () => {
          if (seq !== this.quoteSeq) return;
          this.deliveryCharge.set(0);
          this.deliveryDistanceKm.set(null);
          this.outOfServiceArea.set(false);
          this.deliveryLoading.set(false);
        },
      });
  }

  // --- Paying ---------------------------------------------------------------------------------

  choosePaymentMethod(method: CheckoutPaymentMethod): void {
    if (method === 'COD' && !this.cashOnDeliveryAvailable()) return;
    this.errorMsg.set('');
    this.paymentMethod.set(method);
  }

  /**
   * The customer is back on checkout with an order already placed and unpaid — they pressed Back
   * from the payment page rather than paying, or the handoff failed outright.
   *
   * They are sent to their order rather than left here, for two reasons. This page cannot take
   * the payment: pressing "Pay" again would place a *second* order for the same basket. And the
   * honest answer to "what happened to my payment" is the gateway's, which is exactly what My
   * Orders asks for when handed the order id — it reconciles against Cashfree and says plainly
   * whether anything was charged, instead of this page guessing.
   */
  private goToUnfinishedOrder(orderId: string): void {
    this.cashfreeCheckout.clearAwaitingPayment();
    this.loading.set(false);
    this.router.navigate(['/my-orders'], { queryParams: { cashfreeOrderId: orderId } });
  }

  /**
   * Pressing Back from Cashfree's page restores this one from the browser's back/forward cache,
   * which resumes the app without re-running ngOnInit. Without this the customer would sit here
   * looking at a spinner, and then at an error, for an order that is perfectly fine and merely
   * unpaid.
   */
  onPageShow(): void {
    const orderId = this.cashfreeCheckout.awaitingPayment();
    if (orderId) this.goToUnfinishedOrder(orderId);
  }

  placeOrder(): void {
    this.errorMsg.set('');
    const address = this.address();
    if (!address) return;

    if (this.outOfServiceArea()) {
      this.errorMsg.set(
        `We currently deliver only within ${this.maxRadiusKm()} km of our store. Please pick a delivery address inside that area.`,
      );
      return;
    }

    if (this.isUnsetPin(address)) {
      this.errorMsg.set(
        'That saved address has an unset location pin. Choose another, or add it again with a pin.',
      );
      return;
    }

    if (!this.contactComplete()) {
      this.editingContact.set(true);
      return;
    }

    const cashOnDelivery = this.payingOnDelivery();
    const request: PlaceOrderRequest = {
      fullName: this.fullName().trim(),
      phone: this.phone().trim(),
      address: address.fullAddress,
      latitude: address.latitude,
      longitude: address.longitude,
      notes: this.notes().trim(),
      items: this.checkoutService.items().map((i) => ({
        productId: i.product.id,
        productName: i.product.name,
        // Sent for completeness only - the server prices every line from the catalog itself
        // and ignores whatever arrives here.
        price: effectivePrice(i.product),
        weight: i.product.weight,
        quantity: i.quantity,
      })),
      couponCode: this.appliedCouponCode(),
      useWallet: this.useWallet() && !cashOnDelivery,
      paymentMethod: cashOnDelivery ? 'COD' : 'Online',
    };

    this.loading.set(true);
    this.orderService.placeOrder(request).subscribe({
      next: (res) => {
        // Stock was just decremented server-side; refresh the shared product
        // cache so the products page reflects it without a manual reload.
        this.productService.loadProducts();

        // Pay on delivery: the order is placed and confirmed, and nothing is paid until the door.
        if (cashOnDelivery) {
          this.clearOrderedItems();
          this.loading.set(false);
          this.router.navigate(['/my-orders'], { queryParams: { order: res.id, placed: 'cod' } });
          return;
        }

        // Wallet covered the whole total, so there was no gateway payment to make and the order
        // is already settled - straight to My Orders rather than a payment page.
        if (res.paymentStatus === 'Paid' && !res.paymentSessionId) {
          this.clearOrderedItems();
          this.wallet.load().subscribe({ error: () => {} });
          this.loading.set(false);
          this.router.navigate(['/my-orders']);
          return;
        }

        // The cart is deliberately NOT emptied here. A payment that is declined or walked away
        // from leaves the customer with nothing to retry from if their selection was thrown away
        // the moment the order record was written. My Orders clears it once the payment is
        // actually confirmed, which is the first point at which the sale is real.

        if (res.paymentSessionId) {
          // The order now exists, unpaid. Remembered so that if the customer comes back here by
          // pressing Back rather than by paying, this page recognises the return instead of
          // treating it as a fresh visit.
          this.cashfreeCheckout.markAwaitingPayment(res.id);

          // Runs only if the handoff actually failed and the customer is still here. On success
          // the browser leaves for the payment page, which is why `loading` deliberately stays
          // true. Either way the order exists, so this must not offer to "try again" from here:
          // that would place a second order for the same basket. My Orders is where an unpaid
          // order can actually be paid, and it says what the gateway really thinks happened.
          this.cashfreeCheckout
            .whenHandOffFails(res.paymentSessionId)
            .then(() => this.goToUnfinishedOrder(res.id));
          return;
        }

        this.loading.set(false);
        this.errorMsg.set("We couldn't start the payment. Please try again.");
      },
      error: (err) => {
        this.loading.set(false);
        // The server recognised this basket as one the customer already has an order for, and
        // refused to place a second one because money is already on its way. That order is the
        // answer, so they are sent to it rather than left here being told something went wrong.
        if (err.status === 409 && err.error?.duplicateOfOrderId) {
          this.goToUnfinishedOrder(err.error.duplicateOfOrderId);
          return;
        }
        if (err.status === 401) {
          this.errorMsg.set('Session expired. Please sign in again.');
        } else if (err.error?.cashOnDeliveryUnavailable) {
          // Over the cap, an unverified number, or another pay-on-delivery order still open. Online
          // payment is always open to them, so it is selected for them along with the reason.
          this.paymentMethod.set('Online');
          this.errorMsg.set(
            err.error?.message ?? "Pay on delivery isn't available for this order. Please pay online.",
          );
        } else if (err.status === 503) {
          this.errorMsg.set(
            err.error?.message ??
              "Online payment isn't available right now. You can choose Pay on delivery, or try again in a few minutes.",
          );
        } else if (err.error?.outOfStock) {
          // Someone bought the last one while this order was being filled in.
          this.errorMsg.set(err.error.message ?? 'An item just went out of stock.');
        } else if (err.error?.outOfRange) {
          // The server is the authority on the delivery area — mirror its verdict.
          this.outOfServiceArea.set(true);
          this.maxRadiusKm.set(err.error.maxRadiusKm ?? this.maxRadiusKm());
          this.errorMsg.set(err.error.message ?? 'This address is outside our delivery area.');
        } else {
          // The server's own words first: it routinely knows something worth saying that none of
          // the branches above match.
          this.errorMsg.set(err.error?.message ?? 'Failed to place order. Please try again.');
        }
      },
    });
  }

  /** Only for a sale that is already complete: paid in full from the wallet, or to be paid at the
   * door. An online payment still in flight keeps the basket for a retry. */
  private clearOrderedItems(): void {
    this.checkoutService.items().forEach((item) => this.cartService.removeFromCart(item.product.id));
    this.checkoutService.clear();
  }

  incrementCartQty(index: number): void {
    const item = this.checkoutService.items()[index];
    this.checkoutService.updateQuantity(item.product.id, item.quantity + 1);
  }

  decrementCartQty(index: number): void {
    const item = this.checkoutService.items()[index];
    if (item.quantity <= 1) return;
    this.checkoutService.updateQuantity(item.product.id, item.quantity - 1);
  }

  removeItem(index: number): void {
    const item = this.checkoutService.items()[index];
    this.checkoutService.removeItem(item.product.id);
    if (this.checkoutService.items().length === 0) {
      this.router.navigate(['/cart']);
    }
  }
}
