import { Injectable, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';
import {
  CollectionMethod,
  OfferEligibility,
  AdminStatusChangeResponse,
  AssignDeliveryPartnerRequest,
  CancelOrderResponse,
  CancellationPreviewResponse,
  CashfreePaymentStatusResponse,
  RefundDestination,
  OrderResponse,
  PlaceOrderRequest,
  RefundOrderResponse,
  ResumePaymentResponse,
  StaffUserResponse,
  UpdateMyOrderRequest,
  UpdateMyOrderResponse,
  UpdateOrderStatusRequest,
} from '../models/interfaces';

@Injectable({ providedIn: 'root' })
export class OrderService {
  private readonly apiUrl = `${environment.apiUrl}/orders`;
  private readonly _orders = signal<OrderResponse[]>([]);
  private readonly _deliveryPartners = signal<StaffUserResponse[]>([]);
  private readonly _loading = signal(false);
  private readonly _error = signal<string | null>(null);

  readonly orders = this._orders.asReadonly();
  readonly deliveryPartners = this._deliveryPartners.asReadonly();
  readonly loading = this._loading.asReadonly();
  readonly error = this._error.asReadonly();

  constructor(private http: HttpClient) {}

  loadAll(): void {
    this._loading.set(true);
    this._error.set(null);
    this.http.get<OrderResponse[]>(`${this.apiUrl}/admin/all`).subscribe({
      next: (orders) => {
        this._orders.set(orders);
        this._loading.set(false);
      },
      error: () => {
        this._error.set('Failed to load orders');
        this._loading.set(false);
      },
    });
    this.http.get<StaffUserResponse[]>(`${this.apiUrl}/admin/delivery-partners`).subscribe({
      next: (partners) => this._deliveryPartners.set(partners),
      error: () => {},
    });
  }

  placeOrder(request: PlaceOrderRequest): Observable<OrderResponse> {
    return this.http.post<OrderResponse>(this.apiUrl, request);
  }

  /** Whether the signed-in customer can still use first-order offers (WELCOME10). */
  getOfferEligibility(): Observable<OfferEligibility> {
    return this.http.get<OfferEligibility>(`${this.apiUrl}/my/offer-eligibility`);
  }

  /** Customer edits their own order; allowed until it is Packed. The response carries the money
   * consequences of the edit — a top-up to pay, a refund owed, or a coupon that fell away. */
  updateMyOrder(orderId: string, request: UpdateMyOrderRequest): Observable<UpdateMyOrderResponse> {
    return this.http.put<UpdateMyOrderResponse>(`${this.apiUrl}/my/${orderId}`, request);
  }

  /** Walks away from an edit that was never paid for: the order goes back to exactly what it
   * was, the extra stock is released and nothing is charged. */
  discardAmendment(orderId: string): Observable<OrderResponse> {
    return this.http.delete<OrderResponse>(`${this.apiUrl}/my/${orderId}/amendment`);
  }

  /**
   * Pays what a live order still owes.
   *
   * The amount is never sent — the server works out what is outstanding, asks the gateway about
   * every payment already raised against the order first, and only then creates a new one. That
   * ordering is the whole point: it is what stops a customer being sent to pay a second time for
   * money that has already arrived, or alongside a payment the bank is still deciding on.
   */
  resumePayment(orderId: string): Observable<ResumePaymentResponse> {
    return this.http.post<ResumePaymentResponse>(`${this.apiUrl}/my/${orderId}/pay`, {});
  }

  /** Asks the server to check with the payment gateway directly, rather than waiting for the
   * webhook to land in our own database — that wait is what used to make a customer returning
   * from checkout refresh the page by hand to find out whether their payment went through. */
  getCashfreePaymentStatus(orderId: string): Observable<CashfreePaymentStatusResponse> {
    return this.http.get<CashfreePaymentStatusResponse>(
      `${environment.apiUrl}/payments/cashfree/status/${orderId}`,
    );
  }

  /** The customer chooses where money already captured goes back to: wallet credit lands
   * instantly, a refund to the original payment method is queued for an admin. */
  cancelMyOrder(
    orderId: string,
    refundDestination: RefundDestination,
  ): Observable<CancelOrderResponse> {
    return this.http.patch<CancelOrderResponse>(`${this.apiUrl}/my/${orderId}/cancel`, {
      refundDestination,
    });
  }

  getAdminOrders(): Observable<OrderResponse[]> {
    return this.http.get<OrderResponse[]>(`${this.apiUrl}/admin/all`);
  }

  getDeliveryOrders(): Observable<OrderResponse[]> {
    return this.http.get<OrderResponse[]>(`${this.apiUrl}/delivery/my`);
  }

  getDeliveryPartners(): Observable<StaffUserResponse[]> {
    return this.http.get<StaffUserResponse[]>(`${this.apiUrl}/admin/delivery-partners`);
  }

  /** Cancelling is not just another status - it restores stock, drops any unpaid edit and hands
   * the customer's money back - so the server returns the whole order and what it refunded. */
  updateOrderStatusAsAdmin(
    orderId: string,
    request: UpdateOrderStatusRequest,
  ): Observable<AdminStatusChangeResponse> {
    return this.http.patch<AdminStatusChangeResponse>(
      `${this.apiUrl}/admin/${orderId}/status`,
      request,
    );
  }

  /** What cancelling this order would hand back. Asked before the confirmation is shown, so the
   * admin sees the real figure rather than one the dashboard worked out for itself. */
  previewCancellation(orderId: string): Observable<CancellationPreviewResponse> {
    return this.http.get<CancellationPreviewResponse>(
      `${this.apiUrl}/admin/${orderId}/cancellation-preview`,
    );
  }

  /** Sends money back to the original payment method. The server caps the amount at what the
   * order actually captured and splits it across the gateway orders holding it. */
  refundToSource(orderId: string, refundAmount: number, note?: string): Observable<RefundOrderResponse> {
    return this.http.post<RefundOrderResponse>(`${this.apiUrl}/admin/${orderId}/refund`, {
      refundAmount,
      note: note ?? null,
    });
  }

  assignDeliveryPartner(orderId: string, request: AssignDeliveryPartnerRequest): Observable<void> {
    return this.http.patch<void>(`${this.apiUrl}/admin/${orderId}/assign`, request);
  }

  markDelivered(orderId: string): Observable<void> {
    return this.http.patch<void>(`${this.apiUrl}/delivery/${orderId}/delivered`, {});
  }

  /** Recorded separately from delivery - a partner can hand over the goods without
   * successfully collecting cash, so the two aren't allowed to imply each other. */
  /** The rider recording the door payment, and how it was made. */
  markPaymentCollected(orderId: string, via: CollectionMethod): Observable<void> {
    return this.http.patch<void>(`${this.apiUrl}/delivery/${orderId}/payment-collected`, { via });
  }

  /** The same record made by an admin - for an order they delivered themselves, or one the rider
   * forgot to mark. Without it a delivered Pay-on-delivery order cannot be refunded on a return. */
  markPaymentCollectedAsAdmin(orderId: string, via: CollectionMethod): Observable<OrderResponse> {
    return this.http.patch<OrderResponse>(
      `${this.apiUrl}/admin/${orderId}/payment-collected`,
      { via },
    );
  }
}
