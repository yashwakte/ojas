import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { DeliveryOrders } from './delivery-orders';
import { OrderService } from '../../services/order.service';
import { OrderResponse, paymentLabel } from '../../models/interfaces';

describe('DeliveryOrders', () => {
  const order: OrderResponse = {
    id: 'o1',
    fullName: 'Jane',
    phone: '9999999999',
    address: 'Somewhere, City',
    latitude: 18.5,
    longitude: 73.8,
    notes: '',
    items: [],
    subtotal: 0,
    discountPercentage: 0,
    discountAmount: 0,
    deliveryCharge: 0,
    deliveryDistanceKm: 0,
    totalAmount: 100,
    status: 'Confirmed',
    paymentMethod: 'COD',
    paymentStatus: 'Pending',
    amountPaid: 0,
    walletAmountApplied: 0,
    createdAt: '2024-01-01',
  };
  const deliveredOrder: OrderResponse = { ...order, id: 'o2', status: 'Delivered' };

  let orderServiceSpy: jasmine.SpyObj<OrderService>;

  beforeEach(() => {
    orderServiceSpy = jasmine.createSpyObj('OrderService', [
      'getDeliveryOrders',
      'markDelivered',
      'markPaymentCollected',
    ]);
    TestBed.configureTestingModule({
      imports: [DeliveryOrders],
      providers: [{ provide: OrderService, useValue: orderServiceSpy }],
    });
  });

  function create() {
    const fixture = TestBed.createComponent(DeliveryOrders);
    fixture.detectChanges();
    return fixture;
  }

  it('loads assigned orders on init', () => {
    orderServiceSpy.getDeliveryOrders.and.returnValue(of([order, deliveredOrder]));
    const fixture = create();
    expect(fixture.componentInstance.orders()).toEqual([order, deliveredOrder]);
    expect(fixture.componentInstance.loading()).toBeFalse();
  });

  it('sets an error when loading fails', () => {
    orderServiceSpy.getDeliveryOrders.and.returnValue(throwError(() => new Error('fail')));
    const fixture = create();
    expect(fixture.componentInstance.error()).toBe('Unable to load assigned orders.');
    expect(fixture.componentInstance.loading()).toBeFalse();
  });

  it('openDeliveries counts orders that are not yet delivered', () => {
    orderServiceSpy.getDeliveryOrders.and.returnValue(of([order, deliveredOrder]));
    const fixture = create();
    expect(fixture.componentInstance.openDeliveries()).toBe(1);
  });

  it('markDelivered updates the order status to Delivered on success', () => {
    orderServiceSpy.getDeliveryOrders.and.returnValue(of([order]));
    orderServiceSpy.markDelivered.and.returnValue(of(undefined));
    const fixture = create();

    fixture.componentInstance.markDelivered('o1');

    expect(orderServiceSpy.markDelivered).toHaveBeenCalledWith('o1');
    expect(fixture.componentInstance.orders()[0].status).toBe('Delivered');
    expect(fixture.componentInstance.busyOrderId()).toBeNull();
  });

  it('markDelivered sets an error on failure', () => {
    orderServiceSpy.getDeliveryOrders.and.returnValue(of([order]));
    orderServiceSpy.markDelivered.and.returnValue(throwError(() => new Error('fail')));
    const fixture = create();

    fixture.componentInstance.markDelivered('o1');

    expect(fixture.componentInstance.error()).toBe('Could not mark order as delivered.');
    expect(fixture.componentInstance.busyOrderId()).toBeNull();
  });

  it('markPaymentCollected updates the order paymentStatus to Collected on success', () => {
    orderServiceSpy.getDeliveryOrders.and.returnValue(of([order]));
    orderServiceSpy.markPaymentCollected.and.returnValue(of(undefined));
    const fixture = create();

    fixture.componentInstance.markPaymentCollected('o1', 'cash');

    expect(orderServiceSpy.markPaymentCollected).toHaveBeenCalledWith('o1', 'cash');
    expect(fixture.componentInstance.orders()[0].paymentStatus).toBe('Collected');
    expect(fixture.componentInstance.busyPaymentOrderId()).toBeNull();
  });

  it('markPaymentCollected sets an error on failure, independently of the delivered busy flag', () => {
    orderServiceSpy.getDeliveryOrders.and.returnValue(of([order]));
    orderServiceSpy.markPaymentCollected.and.returnValue(throwError(() => new Error('fail')));
    const fixture = create();

    fixture.componentInstance.markPaymentCollected('o1', 'cash');

    expect(fixture.componentInstance.error()).toBe('Could not mark payment as collected.');
    expect(fixture.componentInstance.busyPaymentOrderId()).toBeNull();
    expect(fixture.componentInstance.busyOrderId()).toBeNull();
  });

  it('statusClass maps known statuses to CSS classes', () => {
    orderServiceSpy.getDeliveryOrders.and.returnValue(of([]));
    const fixture = create();
    const c = fixture.componentInstance;
    expect(c.statusClass('Confirmed')).toBe('status-confirmed');
    expect(c.statusClass('Packed')).toBe('status-packed');
    expect(c.statusClass('Shipped')).toBe('status-shipped');
    expect(c.statusClass('Delivered')).toBe('status-delivered');
    expect(c.statusClass('Pending')).toBe('status-pending');
  });

  it('mapUrl prefers a provided addressMapLink over a generated Google Maps search URL', () => {
    orderServiceSpy.getDeliveryOrders.and.returnValue(of([]));
    const fixture = create();
    expect(fixture.componentInstance.mapUrl('123 St', 'https://maps.example.com/x')).toBe(
      'https://maps.example.com/x',
    );
    expect(fixture.componentInstance.mapUrl('123 St', null)).toBe(
      'https://www.google.com/maps/search/?api=1&query=123%20St',
    );
    expect(fixture.componentInstance.mapUrl('123 St')).toBe(
      'https://www.google.com/maps/search/?api=1&query=123%20St',
    );
  });
  // ---------- how the order says it was paid ----------

  /** COD was retired, so this is what every current order looks like here. */
  const onlinePaidOrder: OrderResponse = {
    ...order,
    id: 'o3',
    paymentMethod: 'Cashfree',
    paymentStatus: 'Paid',
    paymentInstrument: 'upi',
    amountPaid: 100,
  };

  it('describes an online-paid order by how it was actually paid, not as COD', () => {
    orderServiceSpy.getDeliveryOrders.and.returnValue(of([onlinePaidOrder]));
    const fixture = create();

    const rendered = fixture.nativeElement.textContent as string;
    expect(paymentLabel(onlinePaidOrder)).toBe('Paid via UPI');
    expect(rendered).toContain('Paid via UPI');
    expect(rendered).not.toContain('Cash on Delivery');
  });

  it('offers no cash collection on an order already paid online', () => {
    orderServiceSpy.getDeliveryOrders.and.returnValue(of([onlinePaidOrder]));
    const fixture = create();

    // Marking this "Collected" would overwrite a real Paid state and lose what happened.
    expect(fixture.componentInstance.isCashOnDelivery(onlinePaidOrder)).toBeFalse();
    expect(fixture.nativeElement.textContent).not.toContain('Paid by UPI');
    expect(fixture.nativeElement.textContent).not.toContain('Paid in cash');
  });

  it('asks how a Pay-on-delivery order was paid, and records the answer', () => {
    orderServiceSpy.getDeliveryOrders.and.returnValue(of([order]));
    orderServiceSpy.markPaymentCollected.and.returnValue(of(undefined));
    const fixture = create();

    expect(fixture.componentInstance.isCashOnDelivery(order)).toBeTrue();
    const buttons = Array.from(
      fixture.nativeElement.querySelectorAll('.collect-btn') as NodeListOf<HTMLButtonElement>,
    );
    expect(buttons.map((b) => b.textContent!.trim())).toEqual([
      'qr_code_2 Paid by UPI',
      'payments Paid in cash',
    ]);

    buttons[0].click();
    fixture.detectChanges();

    // How they paid decides how a return is refunded, so it goes to the API with the record.
    expect(orderServiceSpy.markPaymentCollected).toHaveBeenCalledWith(order.id, 'upi');
    const updated = fixture.componentInstance.orders().find((o: { id: string }) => o.id === order.id)!;
    expect(updated.paymentStatus).toBe('Collected');
    expect(updated.cashCollectedVia).toBe('upi');
    expect(fixture.nativeElement.querySelector('.collect-btn')).toBeNull();
  });
});
