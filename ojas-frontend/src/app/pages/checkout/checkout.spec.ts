import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { computed, signal } from '@angular/core';
import { of, throwError } from 'rxjs';
import { Checkout } from './checkout';
import { CartService } from '../../services/cart.service';
import { CheckoutService, CheckoutItem } from '../../services/checkout.service';
import { OrderService } from '../../services/order.service';
import { CashfreeCheckoutService } from '../../services/cashfree-checkout.service';
import { ProductService } from '../../services/product.service';
import { AuthService } from '../../services/auth.service';
import { UserService } from '../../services/user.service';
import { DeliveryChargesService } from '../../services/delivery-charges.service';
import { WalletService } from '../../services/wallet.service';
import { DeliveryAddressService } from '../../services/delivery-address.service';
import { Msg91WidgetService } from '../../services/msg91-widget.service';
import {
  AuthResponse,
  OrderResponse,
  Product,
  SavedAddress,
  UserProfileResponse,
} from '../../models/interfaces';

describe('Checkout', () => {
  const product: Product = {
    id: 'p1',
    name: 'Bajra Flour',
    description: 'desc',
    price: 100,
    discount: 0,
    category: 'Flour',
    imageUrl: '',
    galleryImageUrls: [],
    weight: '500g',
    isAvailable: true,
    isListed: true,
    stockQuantity: null,
    lowStockThreshold: 5,
    ingredients: '',
    benefits: '',
    storageInfo: '',
    createdAt: '2024-01-01',
    updatedAt: '2024-01-01',
  };

  const authUser: AuthResponse = {
    id: 'u1',
    fullName: 'Jane Doe',
    email: 'jane@x.com',
    phone: '9999999999',
    role: 'customer',
  };

  const defaultAddress: SavedAddress = {
    label: 'Home',
    phone: '9888877766',
    fullAddress: '123 Main St, Kharadi, Pune - 411014',
    latitude: 18.5,
    longitude: 73.8,
    isDefault: true,
  };

  const profile: UserProfileResponse = {
    id: 'u1',
    fullName: 'Jane Doe',
    email: 'jane@x.com',
    phone: '9999999999',
    createdAt: '2024-01-01',
    savedAddresses: [defaultAddress],
    isEmailVerified: false,
    isPhoneVerified: true,
  };

  const order: OrderResponse = {
    id: 'o1',
    fullName: 'Jane Doe',
    phone: '9999999999',
    address: '123 Main St',
    latitude: 18.5,
    longitude: 73.8,
    notes: '',
    items: [],
    subtotal: 100,
    discountPercentage: 0,
    discountAmount: 0,
    deliveryCharge: 0,
    deliveryDistanceKm: 3,
    totalAmount: 100,
    status: 'Pending',
    paymentMethod: 'Cashfree',
    paymentStatus: 'Pending',
    amountPaid: 0,
    walletAmountApplied: 0,
    paymentSessionId: 'session_abc',
    createdAt: '2024-01-01',
  };

  let items: ReturnType<typeof signal<CheckoutItem[]>>;
  let cartServiceSpy: jasmine.SpyObj<CartService>;
  let checkoutServiceSpy: any;
  let orderServiceSpy: jasmine.SpyObj<OrderService>;
  let cashfreeCheckoutServiceSpy: jasmine.SpyObj<CashfreeCheckoutService>;
  let productServiceSpy: jasmine.SpyObj<ProductService>;
  let authServiceSpy: any;
  let userServiceSpy: jasmine.SpyObj<UserService>;
  let deliveryChargesServiceSpy: jasmine.SpyObj<DeliveryChargesService>;
  let walletServiceSpy: jasmine.SpyObj<WalletService>;
  let walletBalance: ReturnType<typeof signal<number>>;
  /** What the customer is shopping against - the product page's pick, or a guest's. */
  let browsingAddress: ReturnType<typeof signal<SavedAddress | null>>;
  let deliveryAddressStub: { selected: typeof browsingAddress; select: jasmine.Spy };
  let router: Router;
  /** Whether the checkout selection has arrived - false while a signed-in customer's is still
   * coming from the server. */
  let ready: ReturnType<typeof signal<boolean>>;

  beforeEach(() => {
    items = signal<CheckoutItem[]>([{ product, quantity: 2 }]);
    ready = signal(true);
    cartServiceSpy = jasmine.createSpyObj('CartService', ['removeFromCart']);
    checkoutServiceSpy = jasmine.createSpyObj(
      'CheckoutService',
      ['updateQuantity', 'removeItem', 'clear', 'addItem', 'mergeItems'],
      {
        items,
        ready,
      },
    );
    orderServiceSpy = jasmine.createSpyObj('OrderService', ['placeOrder', 'getOfferEligibility']);
    orderServiceSpy.getOfferEligibility.and.returnValue(of({ firstOrder: true }));
    browsingAddress = signal<SavedAddress | null>(null);
    deliveryAddressStub = {
      selected: browsingAddress,
      select: jasmine.createSpy('select').and.callFake((a: SavedAddress) => browsingAddress.set(a)),
    };
    cashfreeCheckoutServiceSpy = jasmine.createSpyObj('CashfreeCheckoutService', [
      'whenHandOffFails',
      'markAwaitingPayment',
      'awaitingPayment',
      'clearAwaitingPayment',
    ]);
    // whenHandOffFails settles ONLY when the handoff failed, so a successful one never settles.
    // This used to be Promise.resolve() against a service whose promise settled on success too,
    // and the "spinner stays up" assertion below only passed because it ran before the microtask
    // did. In a real browser that microtask won, and the customer was told the payment page
    // couldn't open at the exact moment it was opening.
    cashfreeCheckoutServiceSpy.whenHandOffFails.and.returnValue(new Promise<void>(() => {}));
    // No marker by default: an ordinary visit to checkout, not a return from the payment page.
    cashfreeCheckoutServiceSpy.awaitingPayment.and.returnValue(null);
    productServiceSpy = jasmine.createSpyObj('ProductService', ['loadProducts']);
    const user = signal<AuthResponse | null>(authUser);
    authServiceSpy = {
      user,
      isLoggedIn: computed(() => !!user()),
    };
    userServiceSpy = jasmine.createSpyObj('UserService', ['getProfile', 'saveAddress']);
    userServiceSpy.getProfile.and.returnValue(of(profile));
    // The quick address form opens the map, which draws the service area from the saved rules.
    deliveryChargesServiceSpy = jasmine.createSpyObj('DeliveryChargesService', ['previewCharge'], {
      config: signal(null),
    });
    deliveryChargesServiceSpy.previewCharge.and.returnValue(
      of({ distanceKm: 3, charge: 20, isFree: false, isServiceable: true, maxRadiusKm: 25 }),
    );
    walletBalance = signal(0);
    walletServiceSpy = jasmine.createSpyObj('WalletService', ['load'], {
      balance: walletBalance,
    });
    walletServiceSpy.load.and.returnValue(of({ balance: walletBalance(), transactions: [] }));

    TestBed.configureTestingModule({
      imports: [Checkout],
      providers: [
        provideRouter([]),
        { provide: WalletService, useValue: walletServiceSpy },
        { provide: CartService, useValue: cartServiceSpy },
        { provide: CheckoutService, useValue: checkoutServiceSpy },
        { provide: OrderService, useValue: orderServiceSpy },
        { provide: CashfreeCheckoutService, useValue: cashfreeCheckoutServiceSpy },
        { provide: ProductService, useValue: productServiceSpy },
        { provide: AuthService, useValue: authServiceSpy },
        { provide: UserService, useValue: userServiceSpy },
        { provide: DeliveryChargesService, useValue: deliveryChargesServiceSpy },
        { provide: DeliveryAddressService, useValue: deliveryAddressStub },
        // The guest step renders the phone sign-in, which would otherwise pull MSG91's real
        // script into the test browser.
        {
          provide: Msg91WidgetService,
          useValue: {
            captchaElementId: 'msg91-test-captcha',
            preload: () => {},
            initialize: () => Promise.resolve(),
          },
        },
      ],
    });
    router = TestBed.inject(Router);
  });

  function create() {
    const fixture = TestBed.createComponent(Checkout);
    fixture.detectChanges();
    return fixture;
  }

  const typedAddress = {
    fullAddress: 'B-402, Sai Heights, Shivaji Chowk, Sangvi, Pune, Maharashtra - 411027',
    latitude: 18.57,
    longitude: 73.81,
  };

  it('pre-fills the contact from the account and opens the address form when nothing is saved', () => {
    userServiceSpy.getProfile.and.returnValue(of({ ...profile, savedAddresses: [] }));
    const fixture = create();
    expect(fixture.componentInstance.fullName()).toBe('Jane Doe');
    expect(fixture.componentInstance.phone()).toBe('9999999999');
    expect(fixture.componentInstance.addingAddress()).toBeTrue();
  });

  it('loads saved addresses and pre-selects + estimates delivery for the default one', () => {
    const fixture = create();
    expect(fixture.componentInstance.savedAddresses()).toEqual([defaultAddress]);
    expect(fixture.componentInstance.address()).toEqual(defaultAddress);
    expect(fixture.componentInstance.addingAddress()).toBeFalse();
    // The pincode goes along with the pin, because that is what the server actually prices from.
    expect(deliveryChargesServiceSpy.previewCharge).toHaveBeenCalledWith(18.5, 73.8, '411014');
    expect(fixture.componentInstance.deliveryCharge()).toBe(20);
    expect(fixture.componentInstance.deliveryDistanceKm()).toBe(3);
    // The pre-selected address's own phone wins over the account's.
    expect(fixture.componentInstance.phone()).toBe('9888877766');
  });

  it('starts on the address they were already shopping against', () => {
    const office: SavedAddress = {
      ...defaultAddress,
      label: 'Office',
      fullAddress: 'Office 3, Baner, Pune - 411045',
      latitude: 18.56,
      longitude: 73.78,
      isDefault: false,
    };
    browsingAddress.set(office);
    userServiceSpy.getProfile.and.returnValue(of({ ...profile, savedAddresses: [defaultAddress, office] }));
    const fixture = create();
    expect(fixture.componentInstance.address()).toEqual(office);
    // The default is offered as the one-tap alternative.
    expect(fixture.componentInstance.otherSavedAddresses()).toEqual([defaultAddress]);
  });

  it('choosing another saved address takes its phone, falling back to the account phone', () => {
    const fixture = create();
    const officeNoPhone: SavedAddress = {
      ...defaultAddress,
      label: 'Office',
      phone: '',
      fullAddress: 'Office 3, Baner, Pune - 411045',
    };

    fixture.componentInstance.chooseSaved(officeNoPhone);
    expect(fixture.componentInstance.address()).toEqual(officeNoPhone);
    expect(fixture.componentInstance.phone()).toBe('9999999999');
    expect(deliveryAddressStub.select).toHaveBeenCalledWith(officeNoPhone);
  });

  it('saves a new address to the account straight away, under the label the server gives it', () => {
    userServiceSpy.saveAddress.and.returnValue(of({ message: 'ok', label: 'Home 2' }));
    const fixture = create();
    const component = fixture.componentInstance;

    component.changeAddress();
    expect(component.addingAddress()).toBeTrue();
    component.onAddressEntered(typedAddress);

    expect(userServiceSpy.saveAddress).toHaveBeenCalledWith(
      jasmine.objectContaining({ label: 'Home', fullAddress: typedAddress.fullAddress, isDefault: false }),
    );
    expect(component.addingAddress()).toBeFalse();
    expect(component.address()?.label).toBe('Home 2');
    expect(component.savedAddresses().length).toBe(2);
    expect(deliveryAddressStub.select).toHaveBeenCalledWith(jasmine.objectContaining({ label: 'Home 2' }));
  });

  it('backing out of a change keeps the address that was chosen', () => {
    const fixture = create();
    fixture.componentInstance.changeAddress();
    fixture.componentInstance.cancelAddressChange();
    expect(fixture.componentInstance.addingAddress()).toBeFalse();
    expect(fixture.componentInstance.address()).toEqual(defaultAddress);
  });

  it('will not place an order while the address form is open, or without a contact number', () => {
    const fixture = create();
    expect(fixture.componentInstance.canPlaceOrder()).toBeTrue();

    fixture.componentInstance.changeAddress();
    expect(fixture.componentInstance.canPlaceOrder()).toBeFalse();
    fixture.componentInstance.cancelAddressChange();

    fixture.componentInstance.phone.set('12345');
    expect(fixture.componentInstance.canPlaceOrder()).toBeFalse();
  });

  it('redirects to /products when there is nothing to check out', () => {
    items.set([]);
    spyOn(router, 'navigate');
    create();
    expect(router.navigate).toHaveBeenCalledWith(['/products']);
  });

  it('waits for the selection to arrive before deciding there is nothing to check out', () => {
    // A signed-in customer on a device they have not used before: the selection is still on its
    // way from the server when the page opens, so the list is empty for a moment.
    items.set([]);
    ready.set(false);
    spyOn(router, 'navigate');
    const fixture = create();
    expect(router.navigate).not.toHaveBeenCalledWith(['/products']);

    items.set([{ product, quantity: 1 }]);
    ready.set(true);
    fixture.detectChanges();

    expect(router.navigate).not.toHaveBeenCalledWith(['/products']);
    expect(fixture.componentInstance.totalAmount()).toBeGreaterThan(0);
  });

  it('still leaves once the selection has arrived and really is empty', () => {
    items.set([]);
    ready.set(false);
    spyOn(router, 'navigate');
    const fixture = create();

    ready.set(true);
    fixture.detectChanges();

    expect(router.navigate).toHaveBeenCalledWith(['/products']);
  });

  it('totalAmount and grandTotal compute from checkout items and delivery charge', () => {
    const fixture = create();
    expect(fixture.componentInstance.totalAmount()).toBe(200); // 100 * 2
    expect(fixture.componentInstance.grandTotal()).toBe(220); // + 20 delivery
  });

  it('applies no discount automatically, even once the cart clears a coupon threshold', () => {
    items.set([{ product, quantity: 25 }]); // 2500, well past both coupon minimums
    const fixture = create();
    expect(fixture.componentInstance.discount()).toEqual({ percentage: 0, amount: 0 });
    expect(fixture.componentInstance.appliedCouponCode()).toBeNull();
  });

  it('free delivery is still automatic and independent of any coupon', () => {
    items.set([{ product, quantity: 6 }]); // 600, past the ₹500 fallback free-delivery threshold
    const fixture = create();
    expect(fixture.componentInstance.effectiveDeliveryCharge()).toBe(0);
  });

  it('waives delivery at the line that comes with the quote for that address', () => {
    deliveryChargesServiceSpy.previewCharge.and.returnValue(
      of({ distanceKm: 3, charge: 20, isFree: false, isServiceable: true, maxRadiusKm: 25, freeDeliveryAbove: 199 }),
    );
    items.set([{ product, quantity: 1 }]); // 100, under the nearby band's ₹199
    let fixture = create();
    expect(fixture.componentInstance.effectiveDeliveryCharge()).toBe(20);
    expect(fixture.componentInstance.freeDeliveryNudge()).toBe('Add ₹99.00 more to get FREE delivery');

    items.set([{ product, quantity: 2 }]); // 200, past it
    fixture = create();
    expect(fixture.componentInstance.effectiveDeliveryCharge()).toBe(0);
  });

  it('nudges toward free delivery only, since coupons show their own unlock progress', () => {
    items.set([{ product, quantity: 3 }]); // 300, below the ₹500 free-delivery threshold
    let fixture = create();
    expect(fixture.componentInstance.freeDeliveryNudge()).toBe(
      'Add ₹200.00 more to get FREE delivery',
    );

    items.set([{ product, quantity: 6 }]); // 600, past free delivery
    fixture = create();
    expect(fixture.componentInstance.freeDeliveryNudge()).toBeNull();
  });

  it('couponPickerOpen starts closed and opens on request; the popup reports the pick back', () => {
    items.set([{ product, quantity: 11 }]); // 1100
    const fixture = create();
    expect(fixture.componentInstance.couponPickerOpen()).toBeFalse();

    fixture.componentInstance.couponPickerOpen.set(true);
    expect(fixture.componentInstance.couponPickerOpen()).toBeTrue();

    // The picker component owns eligibility/toggle logic itself (see coupon-picker.spec.ts) -
    // checkout only needs to react to whatever code it reports back.
    fixture.componentInstance.appliedCouponCode.set('SAVE5');
    expect(fixture.componentInstance.discount()).toEqual({ percentage: 5, amount: 55 });
    expect(fixture.componentInstance.grandTotal()).toBe(1045); // 1100 - 55 + 0 (free delivery)
  });

  it('switching the applied coupon code replaces the discount', () => {
    items.set([{ product, quantity: 21 }]); // 2100, clears both minimums
    const fixture = create();

    fixture.componentInstance.appliedCouponCode.set('SAVE5');
    expect(fixture.componentInstance.discount()).toEqual({ percentage: 5, amount: 105 });

    // 10% of 2100 is 210, but the welcome offer stops at ₹50.
    fixture.componentInstance.appliedCouponCode.set('WELCOME10');
    expect(fixture.componentInstance.discount()).toEqual({ percentage: 10, amount: 50 });
  });

  it('hides the first-order offer from an account that has ordered before, and drops it if applied', () => {
    orderServiceSpy.getOfferEligibility.and.returnValue(of({ firstOrder: false }));
    items.set([{ product, quantity: 11 }]);
    const fixture = create();

    expect(fixture.componentInstance.coupons().map((c) => c.code)).toEqual(['SAVE5']);
    fixture.componentInstance.appliedCouponCode.set('WELCOME10');
    fixture.detectChanges();
    expect(fixture.componentInstance.appliedCouponCode()).toBeNull();
  });

  it('drops the applied coupon once the cart falls back below its minimum', () => {
    items.set([{ product, quantity: 11 }]); // 1100, clears SAVE5's minimum
    const fixture = create();
    fixture.componentInstance.appliedCouponCode.set('SAVE5');
    fixture.detectChanges();
    expect(fixture.componentInstance.discount()).toEqual({ percentage: 5, amount: 55 });

    items.set([{ product, quantity: 3 }]); // 300, back below SAVE5's ₹599
    fixture.detectChanges();

    expect(fixture.componentInstance.appliedCouponCode()).toBeNull();
    expect(fixture.componentInstance.discount()).toEqual({ percentage: 0, amount: 0 });
  });

  it('placeOrder submits using the selected saved address', () => {
    orderServiceSpy.placeOrder.and.returnValue(of(order));
    const fixture = create();

    fixture.componentInstance.placeOrder();

    expect(orderServiceSpy.placeOrder).toHaveBeenCalledWith(
      jasmine.objectContaining({
        fullName: 'Jane Doe',
        // The selected saved address's own phone, not the account's.
        phone: '9888877766',
        address: '123 Main St, Kharadi, Pune - 411014',
        latitude: 18.5,
        longitude: 73.8,
        couponCode: null,
      }),
    );
    // Stock changed server-side; the cached product list must be refreshed.
    expect(productServiceSpy.loadProducts).toHaveBeenCalled();
  });

  it('placeOrder sends the applied coupon code', () => {
    items.set([{ product, quantity: 11 }]); // 1100, clears SAVE5's minimum
    orderServiceSpy.placeOrder.and.returnValue(of(order));
    const fixture = create();
    fixture.componentInstance.appliedCouponCode.set('SAVE5');

    fixture.componentInstance.placeOrder();

    expect(orderServiceSpy.placeOrder).toHaveBeenCalledWith(
      jasmine.objectContaining({ couponCode: 'SAVE5' }),
    );
  });

  it('placeOrder hands an online order off to the hosted payment page', () => {
    orderServiceSpy.placeOrder.and.returnValue(of(order));
    const fixture = create();

    fixture.componentInstance.placeOrder();

    expect(cashfreeCheckoutServiceSpy.whenHandOffFails).toHaveBeenCalledWith('session_abc');
    // The redirect takes over from here, so the spinner deliberately stays up.
    expect(fixture.componentInstance.loading()).toBeTrue();
  });

  // ---------- pay on delivery ----------

  it('places a pay-on-delivery order without the gateway, and shows it on My Orders', async () => {
    orderServiceSpy.placeOrder.and.returnValue(
      of({ ...order, paymentMethod: 'COD', paymentStatus: 'Pending', paymentSessionId: null }),
    );
    walletBalance.set(1000);
    const navigateSpy = spyOn(router, 'navigate');
    const fixture = create();

    fixture.componentInstance.choosePaymentMethod('COD');
    // Wallet credit is for online payment only: the rider collects one clear amount.
    expect(fixture.componentInstance.walletApplied()).toBe(0);
    fixture.componentInstance.placeOrder();
    await fixture.whenStable();

    expect(orderServiceSpy.placeOrder).toHaveBeenCalledWith(
      jasmine.objectContaining({ paymentMethod: 'COD', useWallet: false }),
    );
    expect(cashfreeCheckoutServiceSpy.whenHandOffFails).not.toHaveBeenCalled();
    expect(cartServiceSpy.removeFromCart).toHaveBeenCalledWith('p1');
    expect(checkoutServiceSpy.clear).toHaveBeenCalled();
    expect(navigateSpy).toHaveBeenCalledWith(['/my-orders'], {
      queryParams: { order: 'o1', placed: 'cod' },
    });
  });

  it('offers pay on delivery only up to ₹1,000, and moves back to online past it', () => {
    const fixture = create();
    fixture.componentInstance.choosePaymentMethod('COD');
    expect(fixture.componentInstance.paymentMethod()).toBe('COD');

    items.set([{ product, quantity: 11 }]); // 1100
    fixture.detectChanges();

    expect(fixture.componentInstance.cashOnDeliveryAvailable()).toBeFalse();
    expect(fixture.componentInstance.paymentMethod()).toBe('Online');
    fixture.componentInstance.choosePaymentMethod('COD');
    expect(fixture.componentInstance.paymentMethod()).toBe('Online');
  });

  it('switches to online with the reason when the server refuses pay on delivery', () => {
    orderServiceSpy.placeOrder.and.returnValue(
      throwError(() => ({
        status: 400,
        error: { cashOnDeliveryUnavailable: true, message: 'You already have a pay-on-delivery order on its way.' },
      })),
    );
    const fixture = create();
    fixture.componentInstance.choosePaymentMethod('COD');

    fixture.componentInstance.placeOrder();

    expect(fixture.componentInstance.paymentMethod()).toBe('Online');
    expect(fixture.componentInstance.errorMsg()).toBe('You already have a pay-on-delivery order on its way.');
  });

  it('placeOrder sets a session-expired message on 401', () => {
    orderServiceSpy.placeOrder.and.returnValue(throwError(() => ({ status: 401 })));
    const fixture = create();

    fixture.componentInstance.placeOrder();

    expect(fixture.componentInstance.errorMsg()).toBe('Session expired. Please sign in again.');
    expect(fixture.componentInstance.loading()).toBeFalse();
  });

  it('placeOrder sets a generic error message on other failures', () => {
    orderServiceSpy.placeOrder.and.returnValue(throwError(() => ({ status: 500 })));
    const fixture = create();

    fixture.componentInstance.placeOrder();

    expect(fixture.componentInstance.errorMsg()).toBe('Failed to place order. Please try again.');
  });

  /**
   * A 502 from the order endpoint means the order record exists and only the payment handoff
   * fell over, which is a different thing from the order having failed — and the server says so.
   * Replacing that with "failed to place order" told the customer something both vaguer and
   * slightly untrue about what had just happened to their basket.
   */
  it('placeOrder prefers what the server actually said over the generic message', () => {
    orderServiceSpy.placeOrder.and.returnValue(
      throwError(() => ({
        status: 502,
        error: { message: "We couldn't start the payment. Please try again." },
      })),
    );
    const fixture = create();

    fixture.componentInstance.placeOrder();

    expect(fixture.componentInstance.errorMsg()).toBe(
      "We couldn't start the payment. Please try again.",
    );
  });

  it('placeOrder surfaces the server message when Cashfree is not configured (503)', () => {
    orderServiceSpy.placeOrder.and.returnValue(
      throwError(() => ({ status: 503, error: { message: 'Online payment is unavailable.' } })),
    );
    const fixture = create();

    fixture.componentInstance.placeOrder();

    expect(fixture.componentInstance.errorMsg()).toBe('Online payment is unavailable.');
  });

  it('keeps the cart while handing off to payment, so a declined card leaves it to retry from', async () => {
    orderServiceSpy.placeOrder.and.returnValue(of(order));
    const fixture = create();

    fixture.componentInstance.placeOrder();
    await fixture.whenStable();

    expect(cashfreeCheckoutServiceSpy.whenHandOffFails).toHaveBeenCalledWith('session_abc');
    // Emptying the basket here is what used to leave a customer whose payment failed with
    // nothing to try again from. My Orders clears it once the payment is actually confirmed.
    expect(checkoutServiceSpy.clear).not.toHaveBeenCalled();
    expect(cartServiceSpy.removeFromCart).not.toHaveBeenCalled();
  });

  /**
   * The order already exists by this point, so this page must not offer to "try again" from here
   * — pressing Proceed to Pay again would place a second order for the same basket. My Orders is
   * where an unpaid order can actually be paid, and it asks the gateway what really happened
   * rather than this page guessing.
   */
  it('sends the customer to their unpaid order when the payment page never opens', async () => {
    orderServiceSpy.placeOrder.and.returnValue(of(order));
    cashfreeCheckoutServiceSpy.whenHandOffFails.and.returnValue(Promise.resolve());
    const navigateSpy = spyOn(router, 'navigate');
    const fixture = create();

    fixture.componentInstance.placeOrder();
    await fixture.whenStable();

    expect(fixture.componentInstance.loading()).toBeFalse();
    expect(navigateSpy).toHaveBeenCalledWith(['/my-orders'], {
      queryParams: { cashfreeOrderId: order.id },
    });
    expect(cashfreeCheckoutServiceSpy.clearAwaitingPayment).toHaveBeenCalled();
  });

  /**
   * The case the customer actually reported: they reach Cashfree's page, decide not to pay, and
   * press Back. That used to land them here being told "We couldn't open the payment page" — for
   * a page that had opened perfectly well, about an order that already exists. Pressing Back can
   * restore this page from the browser's cache without re-running ngOnInit, which is why the
   * pageshow handler carries this and not only ngOnInit.
   */
  it('sends a customer who backs out of the payment page to their order, not to an error', () => {
    cashfreeCheckoutServiceSpy.awaitingPayment.and.returnValue('order-1');
    const navigateSpy = spyOn(router, 'navigate');
    const fixture = create();

    fixture.componentInstance.onPageShow();

    expect(navigateSpy).toHaveBeenCalledWith(['/my-orders'], {
      queryParams: { cashfreeOrderId: 'order-1' },
    });
    expect(fixture.componentInstance.errorMsg()).toBe('');
  });

  it('leaves an ordinary visit to checkout alone', () => {
    cashfreeCheckoutServiceSpy.awaitingPayment.and.returnValue(null);
    const navigateSpy = spyOn(router, 'navigate');
    const fixture = create();

    fixture.componentInstance.onPageShow();

    expect(navigateSpy).not.toHaveBeenCalledWith(['/my-orders'], jasmine.anything());
  });

  it('remembers the order it sent the customer off to pay for', async () => {
    orderServiceSpy.placeOrder.and.returnValue(of(order));
    const navigateSpy = spyOn(router, 'navigate');
    const fixture = create();

    fixture.componentInstance.placeOrder();
    await fixture.whenStable();

    expect(cashfreeCheckoutServiceSpy.markAwaitingPayment).toHaveBeenCalledWith(order.id);
  });

  // ---------- wallet ----------

  // ---------- money never shows more than two decimals ----------

  it('caps the free-delivery nudge at two decimals instead of leaking float noise', () => {
    // 3 x 158.57 = 475.71 in decimal, but 475.70999999999998 in binary floating point, so the
    // shortfall used to render as "Add ₹24.29000000000002 more".
    const odd: Product = { ...product, price: 158.57, discount: 0 };
    items.set([{ product: odd, quantity: 3 }]);
    const fixture = create();

    const nudge = fixture.componentInstance.freeDeliveryNudge();

    expect(nudge).toBe('Add ₹24.29 more to get FREE delivery');
  });

  it('rounds the cart total to the paise rather than carrying float noise into it', () => {
    const odd: Product = { ...product, price: 158.57, discount: 0 };
    items.set([{ product: odd, quantity: 3 }]);
    const fixture = create();

    expect(fixture.componentInstance.totalAmount()).toBe(475.71);
    expect(fixture.componentInstance.grandTotal().toString()).not.toContain('0000');
  });

  it('applies no wallet credit when the balance is empty', () => {
    const fixture = create();

    expect(fixture.componentInstance.walletApplied()).toBe(0);
    expect(fixture.componentInstance.amountDueOnline()).toBe(
      fixture.componentInstance.grandTotal(),
    );
  });

  it('spends only up to the order total, leaving the rest of the balance alone', () => {
    walletBalance.set(1000);
    const fixture = create();

    // Cart is 200 + 20 delivery = 220, well under the balance.
    expect(fixture.componentInstance.grandTotal()).toBe(220);
    expect(fixture.componentInstance.walletApplied()).toBe(220);
    expect(fixture.componentInstance.amountDueOnline()).toBe(0);
  });

  it('covers part of the order and leaves the remainder for the gateway', () => {
    walletBalance.set(100);
    const fixture = create();

    expect(fixture.componentInstance.walletApplied()).toBe(100);
    expect(fixture.componentInstance.amountDueOnline()).toBe(120);
  });

  it('never labels the outstanding figure as the amount the wallet covered', () => {
    // The two are different numbers, and pairing one's label with the other's value produced a
    // summary reading "Covered by wallet  ₹0.00" on an order the wallet had covered in full.
    walletBalance.set(1000);
    const fixture = create();
    fixture.detectChanges();

    const text: string = fixture.nativeElement.textContent;
    expect(fixture.componentInstance.amountDueOnline()).toBe(0);
    expect(text).toContain('To pay online');
    expect(text).not.toContain('Covered by wallet');
    // The amount the wallet actually took is shown on its own row, as a deduction.
    expect(text).toContain('220.00');
  });

  it('unticking the wallet leaves the balance unspent', () => {
    walletBalance.set(1000);
    const fixture = create();

    fixture.componentInstance.useWallet.set(false);

    expect(fixture.componentInstance.walletApplied()).toBe(0);
    expect(fixture.componentInstance.amountDueOnline()).toBe(220);
  });

  it('sends the wallet preference with the order', () => {
    orderServiceSpy.placeOrder.and.returnValue(of(order));
    const fixture = create();
    fixture.componentInstance.useWallet.set(false);

    fixture.componentInstance.placeOrder();

    expect(orderServiceSpy.placeOrder).toHaveBeenCalledWith(
      jasmine.objectContaining({ useWallet: false }),
    );
  });

  it('goes straight to My Orders when the wallet covered the whole total', async () => {
    // No payment session because there was nothing left to charge.
    orderServiceSpy.placeOrder.and.returnValue(
      of({ ...order, paymentMethod: 'Wallet', paymentStatus: 'Paid', paymentSessionId: null }),
    );
    spyOn(router, 'navigate');
    const fixture = create();

    fixture.componentInstance.placeOrder();
    await fixture.whenStable();

    expect(cashfreeCheckoutServiceSpy.whenHandOffFails).not.toHaveBeenCalled();
    expect(router.navigate).toHaveBeenCalledWith(['/my-orders']);
    expect(fixture.componentInstance.errorMsg()).toBe('');
    // Nothing was left to pay, so there is no payment that could still fail - this is the one
    // path where emptying the basket at once is right.
    expect(cartServiceSpy.removeFromCart).toHaveBeenCalledWith('p1');
    expect(checkoutServiceSpy.clear).toHaveBeenCalled();
  });

  it('surfaces a clear error when the order comes back with no payment session at all', async () => {
    orderServiceSpy.placeOrder.and.returnValue(of({ ...order, paymentSessionId: null }));
    const fixture = create();

    fixture.componentInstance.placeOrder();
    await fixture.whenStable();

    expect(cashfreeCheckoutServiceSpy.whenHandOffFails).not.toHaveBeenCalled();
    expect(fixture.componentInstance.errorMsg()).toContain("couldn't start the payment");
  });

  it('incrementCartQty / decrementCartQty delegate to checkoutService.updateQuantity', () => {
    const fixture = create();
    fixture.componentInstance.incrementCartQty(0);
    expect(checkoutServiceSpy.updateQuantity).toHaveBeenCalledWith('p1', 3);

    fixture.componentInstance.decrementCartQty(0);
    // item quantity in the signal is still the original mock value (2), decrement calls with 1
    expect(checkoutServiceSpy.updateQuantity).toHaveBeenCalledWith('p1', 1);
  });

  it('decrementCartQty does nothing when quantity is already 1', () => {
    items.set([{ product, quantity: 1 }]);
    const fixture = create();
    checkoutServiceSpy.updateQuantity.calls.reset();

    fixture.componentInstance.decrementCartQty(0);

    expect(checkoutServiceSpy.updateQuantity).not.toHaveBeenCalled();
  });

  it('removeItem removes via checkoutService and navigates to /cart when nothing is left', () => {
    const fixture = create();
    spyOn(router, 'navigate');
    checkoutServiceSpy.removeItem.and.callFake(() => items.set([]));

    fixture.componentInstance.removeItem(0);

    expect(checkoutServiceSpy.removeItem).toHaveBeenCalledWith('p1');
    expect(router.navigate).toHaveBeenCalledWith(['/cart']);
  });
  describe('as a guest', () => {
    beforeEach(() => {
      authServiceSpy.user.set(null);
      // Signing in scrolls the page to step two. Left real, it scrolls the test runner's own
      // page, and the specs that run afterwards and measure what is on screen start failing.
      spyOn(Element.prototype, 'scrollIntoView');
    });

    it('starts with the address - and the fee - before asking anything else', () => {
      const fixture = create();
      const el: HTMLElement = fixture.nativeElement;

      expect(el.querySelector('app-quick-address')).not.toBeNull();
      expect(el.querySelector('app-phone-signin')).toBeNull();
      expect(el.querySelectorAll('.step-locked').length).toBe(2);
      expect(el.querySelector('.place-order-btn')).toBeNull();
      expect(userServiceSpy.getProfile).not.toHaveBeenCalled();
      expect(walletServiceSpy.load).not.toHaveBeenCalled();
    });

    it('asks for the number once the address is in, keeping the address on this device', () => {
      const fixture = create();
      fixture.componentInstance.onAddressEntered(typedAddress);
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelector('app-phone-signin')).not.toBeNull();
      expect(deliveryAddressStub.select).toHaveBeenCalledWith(
        jasmine.objectContaining({ fullAddress: typedAddress.fullAddress }),
      );
      // Priced straight away - the total is on screen before any sign-in.
      expect(deliveryChargesServiceSpy.previewCharge).toHaveBeenCalledWith(18.57, 73.81, '411027');
      // Nothing to save it to yet.
      expect(userServiceSpy.saveAddress).not.toHaveBeenCalled();
    });

    it('opens payment on sign-in, still delivering to the address typed as a guest', () => {
      const fixture = create();
      const component = fixture.componentInstance;
      component.onAddressEntered(typedAddress);

      authServiceSpy.user.set(authUser);
      component.onSignedIn({ session: authUser, isNewAccount: false, emailVerified: false });
      fixture.detectChanges();

      expect(userServiceSpy.getProfile).toHaveBeenCalled();
      expect(walletServiceSpy.load).toHaveBeenCalled();
      expect(component.signedInNote()).toBe('returning');
      expect(component.address()?.fullAddress).toBe(typedAddress.fullAddress);
      expect(component.phone()).toBe('9999999999');
      expect(fixture.nativeElement.querySelector('app-phone-signin')).toBeNull();
      expect(fixture.nativeElement.querySelector('.place-order-btn')).not.toBeNull();
      // Signing in carried it into the account already (DeliveryAddressService), so no second copy.
      expect(userServiceSpy.saveAddress).not.toHaveBeenCalled();
    });

    it('saves the guest address itself when signing in did not carry it over', () => {
      userServiceSpy.saveAddress.and.returnValue(of({ message: 'ok', label: 'Home 2' }));
      const fixture = create();
      const component = fixture.componentInstance;
      component.onAddressEntered(typedAddress);

      // This device already held an address for the account, which signing in switched to.
      browsingAddress.set(defaultAddress);
      authServiceSpy.user.set(authUser);
      component.onSignedIn({ session: authUser, isNewAccount: false, emailVerified: false });

      expect(userServiceSpy.saveAddress).toHaveBeenCalledWith(
        jasmine.objectContaining({ fullAddress: typedAddress.fullAddress, phone: '9999999999' }),
      );
      expect(component.address()?.fullAddress).toBe(typedAddress.fullAddress);
      expect(component.address()?.label).toBe('Home 2');
    });
  });

  it('offers to verify an unverified email, and shows it verified once it is', () => {
    const fixture = create();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.email-verify-btn')).not.toBeNull();

    fixture.componentInstance.onEmailVerified({ ...profile, isEmailVerified: true });
    fixture.detectChanges();

    expect(el.querySelector('.email-verify-btn')).toBeNull();
    expect(el.querySelector('.email-badge--ok')).not.toBeNull();
  });
});
