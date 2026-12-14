using MongoDB.Driver;
using OjasApi.Models;

namespace OjasApi.Services;

public class OrderService(IMongoDbService db)
{
    private readonly IMongoCollection<Order> _orders = db.Orders;

    /// <summary>Paid at Cashfree's hosted page.</summary>
    public const string OnlinePaymentMethod = "Cashfree";

    /// <summary>
    /// Pay on Delivery - cash or UPI to our own rider at the door. Retired 2026-08-22 and brought
    /// back 2026-12-14, when three months of ads had produced no order at all from a customer who
    /// had never heard of Ojas and was being asked to pay up front. Such an order is placed
    /// already "Pending" with nothing owed online: it is never an unpaid twin, never offered a Pay
    /// button, and its money is recorded by the rider's "payment collected".
    /// </summary>
    public const string CashOnDeliveryPaymentMethod = "COD";

    public static bool IsCashOnDelivery(Order order) =>
        string.Equals(order.PaymentMethod, CashOnDeliveryPaymentMethod, StringComparison.OrdinalIgnoreCase);

    /// <summary>An order whose wallet balance covered the entire total never reaches the gateway.
    /// It stops being one the moment any gateway payment lands against it - see
    /// <see cref="TryRecordPaymentAsync"/>.</summary>
    public const string WalletPaymentMethod = "Wallet";

    public static readonly HashSet<string> AllowedStatuses =
    [
        "Pending",
        "Confirmed",
        "Packed",
        "Shipped",
        "Delivered",
        "Cancelled"
    ];

    /// <summary>
    /// Statuses at which a customer may still change or cancel their own order.
    /// Once it is Packed the goods are physically committed, so the window shuts.
    /// </summary>
    private static readonly HashSet<string> CustomerEditableStatuses =
    [
        "Pending",
        "Confirmed"
    ];

    public static bool IsCustomerEditable(string status) =>
        CustomerEditableStatuses.Contains(NormalizeStatus(status) ?? string.Empty);

    /// <summary>How long an unpaid edit is held before its changes are dropped and the stock it
    /// reserved goes back on the shelf. Long enough to finish a bank's 3-D Secure or a UPI collect
    /// request, short enough that an abandoned payment page doesn't hold goods all day.</summary>
    public static readonly TimeSpan AmendmentLifetime = TimeSpan.FromMinutes(30);

    /// <summary>Net stock change per product between two versions of an order's items: positive
    /// means more has to come off the shelf, negative means some goes back.</summary>
    public static List<(string ProductId, int Quantity, string ProductName)> StockDelta(
        List<OrderItem> before,
        List<OrderItem> after)
    {
        var deltas = new Dictionary<string, (int Quantity, string Name)>();

        foreach (var item in after)
        {
            deltas.TryGetValue(item.ProductId, out var current);
            deltas[item.ProductId] = (current.Quantity + item.Quantity, item.ProductName);
        }

        foreach (var item in before)
        {
            deltas.TryGetValue(item.ProductId, out var current);
            deltas[item.ProductId] = (current.Quantity - item.Quantity, current.Name ?? item.ProductName);
        }

        return deltas
            .Where(kv => kv.Value.Quantity != 0)
            .Select(kv => (kv.Key, kv.Value.Quantity, kv.Value.Name))
            .ToList();
    }

    // "Collected" is legacy COD cash-in-hand, kept for orders placed before COD was retired.
    // "Paid"/"Failed" are the Cashfree outcomes, driven by the webhook or a server-side status
    // query - never by the customer-facing redirect. "PartiallyPaid" is an order whose total was
    // raised by an edit past what has actually been captured, so the top-up is still outstanding;
    // it exists so an admin never mistakes an underpaid order for a settled one.
    public static readonly HashSet<string> AllowedPaymentStatuses =
        ["Pending", "Collected", "Paid", "PartiallyPaid", "Failed"];

    /// <summary>
    /// Whether this account has already bought something - the test for a first-order coupon.
    /// A purchase is an order that was not cancelled and either took money (paid, part-paid, paid
    /// from wallet) or is Pay on Delivery. An online order still waiting at the payment page does
    /// not count, so walking away from Cashfree and coming back does not cost the customer their
    /// welcome offer. <paramref name="excludeOrderId"/> is the order being edited, which must not
    /// disqualify itself.
    /// </summary>
    public async Task<bool> HasPurchasedBeforeAsync(string userId, string? excludeOrderId = null)
    {
        var filter = Builders<Order>.Filter.And(
            Builders<Order>.Filter.Eq(o => o.UserId, userId),
            Builders<Order>.Filter.Ne(o => o.Status, "Cancelled"),
            Builders<Order>.Filter.Or(
                Builders<Order>.Filter.In(o => o.PaymentStatus, new[] { "Paid", "PartiallyPaid", "Collected" }),
                Builders<Order>.Filter.Eq(o => o.PaymentMethod, CashOnDeliveryPaymentMethod)));

        if (!string.IsNullOrEmpty(excludeOrderId))
            filter &= Builders<Order>.Filter.Ne(o => o.Id, excludeOrderId);

        return await _orders.Find(filter).AnyAsync();
    }

    /// <summary>The customer's Pay-on-Delivery order that has not been delivered or cancelled
    /// yet, if any. One at a time per account limits what an unattended order can cost.</summary>
    /// <param name="excludeOrderId">The order just inserted, when this runs straight after the
    /// insert to settle two placements that raced past the check. Oldest first, so the race is
    /// decided in favour of the order that already existed.</param>
    public async Task<Order?> FindOpenCashOnDeliveryOrderAsync(string userId, string? excludeOrderId = null)
    {
        var filter = Builders<Order>.Filter.And(
            Builders<Order>.Filter.Eq(o => o.UserId, userId),
            Builders<Order>.Filter.Eq(o => o.PaymentMethod, CashOnDeliveryPaymentMethod),
            Builders<Order>.Filter.Eq(o => o.ReplacedByOrderId, null),
            Builders<Order>.Filter.Nin(o => o.Status, new[] { "Delivered", "Cancelled" }));

        if (!string.IsNullOrEmpty(excludeOrderId))
            filter &= Builders<Order>.Filter.Ne(o => o.Id, excludeOrderId);

        return await _orders.Find(filter).SortBy(o => o.CreatedAt).FirstOrDefaultAsync();
    }

    public async Task<Order> CreateOrderAsync(Order order)
    {
        await _orders.InsertOneAsync(order);
        return order;
    }

    /// <summary>
    /// Replaces the mutable parts of an order (items, delivery details) and the
    /// recomputed money. Guarded by status so a packed order can't shift underneath
    /// the person picking it.
    /// </summary>
    public async Task<bool> UpdateOrderContentsAsync(
        string orderId,
        List<OrderItem> items,
        string fullName,
        string phone,
        string address,
        double latitude,
        double longitude,
        string? addressMapLink,
        string notes,
        decimal subtotal,
        string? couponCode,
        decimal discountPercentage,
        decimal discountAmount,
        decimal deliveryCharge,
        double deliveryDistanceKm,
        decimal totalAmount)
    {
        var update = Builders<Order>.Update
            .Set(o => o.Items, items)
            .Set(o => o.FullName, fullName)
            .Set(o => o.Phone, phone)
            .Set(o => o.Address, address)
            .Set(o => o.Latitude, latitude)
            .Set(o => o.Longitude, longitude)
            .Set(o => o.AddressMapLink, addressMapLink)
            .Set(o => o.Notes, notes)
            .Set(o => o.Subtotal, subtotal)
            .Set(o => o.CouponCode, couponCode)
            .Set(o => o.DiscountPercentage, discountPercentage)
            .Set(o => o.DiscountAmount, discountAmount)
            .Set(o => o.DeliveryCharge, deliveryCharge)
            .Set(o => o.DeliveryDistanceKm, deliveryDistanceKm)
            .Set(o => o.TotalAmount, totalAmount)
            .Set(o => o.UpdatedAt, DateTime.UtcNow);

        var result = await _orders.UpdateOneAsync(o => o.Id == orderId, update);
        return result.MatchedCount > 0;
    }

    /// <summary>
    /// The customer's own order list. A failed attempt that has since been retried is left out:
    /// they want to see the order they are actually trying to place, not the trail of dead
    /// attempts behind it. Admins get the full history from <see cref="GetAllOrdersAsync"/>,
    /// because support does need that trail.
    /// </summary>
    public async Task<List<Order>> GetOrdersByUserAsync(string userId)
    {
        return await _orders
            .Find(o => o.UserId == userId && o.ReplacedByOrderId == null)
            .SortByDescending(o => o.CreatedAt)
            .ToListAsync();
    }

    /// <summary>
    /// The live, unpaid order this customer already has for exactly this basket, if there is one.
    ///
    /// This is what stops a second order being minted for a basket that already has one. Every
    /// other guard against that is in the browser — a disabled button, a sessionStorage marker —
    /// and every one of them is defeated by the ordinary ways a customer comes back to a checkout
    /// they walked away from: a rebuilt tab, a cleared session store, a second press while the
    /// payment SDK is still loading. Each of those used to place another order, take stock for it
    /// again, and leave the customer looking at two live orders for one basket.
    ///
    /// Matched on contents rather than on a client-supplied key, because the client is exactly
    /// what cannot be trusted to remember: same items and quantities, same total, same coupon and
    /// the same address. A customer deliberately ordering something different, or re-ordering the
    /// same basket once the first one is <em>paid</em>, is untouched — only an unpaid twin inside
    /// the payment window collapses into the order that already exists.
    /// </summary>
    /// <param name="excludeOrderId">The order being placed right now, when this runs immediately
    /// after the insert to settle a race. Left null on the ordinary check, before anything
    /// exists.</param>
    public async Task<Order?> FindUnpaidTwinAsync(
        string userId, Order candidate, TimeSpan window, string? excludeOrderId = null)
    {
        var placedSince = DateTime.UtcNow - window;

        var live = await _orders
            .Find(Builders<Order>.Filter.And(
                Builders<Order>.Filter.Eq(o => o.UserId, userId),
                Builders<Order>.Filter.Eq(o => o.ReplacedByOrderId, null),
                Builders<Order>.Filter.Eq(o => o.Status, "Pending"),
                // A Pay-on-Delivery order owes nothing online and is not waiting at the gateway;
                // collapsing a new basket into it would answer with a payment page for cash.
                Builders<Order>.Filter.Ne(o => o.PaymentMethod, CashOnDeliveryPaymentMethod),
                // "PartiallyPaid" belongs here as much as "Pending": an order the wallet part-paid
                // whose gateway leg was never completed is still an order awaiting payment, and
                // leaving it out is how a customer with wallet credit got duplicates anyway.
                Builders<Order>.Filter.In(o => o.PaymentStatus, new[] { "Pending", "PartiallyPaid" }),
                Builders<Order>.Filter.Gte(o => o.CreatedAt, placedSince)))
            // Oldest first, so a race is always decided in favour of the order that already
            // existed rather than by whichever query happened to run last.
            .SortBy(o => o.CreatedAt)
            .ToListAsync();

        // An order with a pending edit has its own payment to make for its own amount, and is not
        // a stand-in for a fresh basket.
        return live.FirstOrDefault(o =>
            !string.Equals(o.Id, excludeOrderId, StringComparison.Ordinal) &&
            o.PendingAmendment == null &&
            IsSameBasket(o, candidate));
    }

    /// <summary>
    /// Stands down an order that turned out to be a duplicate of one already in flight, pointing
    /// it at the one being kept so it drops out of the customer's list exactly as a retried
    /// attempt does.
    ///
    /// This is the loser of a genuine race — two tabs, or a request the browser sent twice — where
    /// both placements passed the duplicate check before either had inserted. It is deliberately
    /// not a delete: an admin looking for why stock moved should be able to find it.
    /// </summary>
    public async Task<bool> RetireDuplicateAsync(string duplicateOrderId, string keptOrderId)
    {
        var result = await _orders.UpdateOneAsync(
            Builders<Order>.Filter.And(
                Builders<Order>.Filter.Eq(o => o.Id, duplicateOrderId),
                Builders<Order>.Filter.Eq(o => o.ReplacedByOrderId, null)),
            Builders<Order>.Update
                .Set(o => o.Status, "Cancelled")
                .Set(o => o.ReplacedByOrderId, keptOrderId)
                .Set(o => o.UpdatedAt, DateTime.UtcNow));

        return result.ModifiedCount > 0;
    }

    /// <summary>The live order that replaced a failed one, if that retry has already happened.
    /// Pressing "Try payment again" twice names the same dead order both times, and the second
    /// press must land on the replacement rather than mint a third order beside it. Refuses
    /// anything that isn't this customer's own.</summary>
    public async Task<Order?> GetLiveReplacementAsync(string failedOrderId, string userId)
    {
        var failed = await GetOrderByIdAsync(failedOrderId);
        if (failed?.ReplacedByOrderId is not { } replacementId ||
            !string.Equals(failed.UserId, userId, StringComparison.Ordinal))
            return null;

        var replacement = await GetOrderByIdAsync(replacementId);
        if (replacement == null ||
            !string.Equals(replacement.UserId, userId, StringComparison.Ordinal) ||
            replacement.ReplacedByOrderId != null ||
            !string.Equals(replacement.Status, "Pending", StringComparison.OrdinalIgnoreCase) ||
            replacement.PendingAmendment != null ||
            IsCashOnDelivery(replacement) ||
            replacement.PaymentStatus is not ("Pending" or "PartiallyPaid"))
            return null;

        return replacement;
    }

    /// <summary>Whether two orders are the same purchase: the same products in the same
    /// quantities, for the same money, to the same address, under the same coupon. Quantities are
    /// summed per product first, so a basket that arrives as two lines of the same item still
    /// matches one that arrives as a single line of the total.</summary>
    public static bool IsSameBasket(Order existing, Order candidate) =>
        existing.TotalAmount == candidate.TotalAmount &&
        string.Equals(existing.Address, candidate.Address, StringComparison.Ordinal) &&
        string.Equals(existing.CouponCode ?? string.Empty, candidate.CouponCode ?? string.Empty,
            StringComparison.OrdinalIgnoreCase) &&
        BasketLines(existing.Items).SequenceEqual(BasketLines(candidate.Items));

    private static List<(string ProductId, int Quantity)> BasketLines(List<OrderItem> items) =>
        items
            .GroupBy(i => i.ProductId, StringComparer.Ordinal)
            .Select(g => (ProductId: g.Key, Quantity: g.Sum(i => i.Quantity)))
            .OrderBy(l => l.ProductId, StringComparer.Ordinal)
            .ToList();

    /// <summary>Points a failed order at the one placed to replace it, retiring it from the
    /// customer's list. Refuses anything that isn't that customer's own failed order, so the id
    /// coming from the browser can't be used to hide someone else's order — or a live one.</summary>
    public async Task<bool> MarkReplacedByAsync(string failedOrderId, string replacementOrderId, string userId)
    {
        var result = await _orders.UpdateOneAsync(
            Builders<Order>.Filter.And(
                Builders<Order>.Filter.Eq(o => o.Id, failedOrderId),
                Builders<Order>.Filter.Eq(o => o.UserId, userId),
                Builders<Order>.Filter.Eq(o => o.PaymentStatus, "Failed"),
                Builders<Order>.Filter.Eq(o => o.ReplacedByOrderId, null)),
            Builders<Order>.Update
                .Set(o => o.ReplacedByOrderId, replacementOrderId)
                .Set(o => o.UpdatedAt, DateTime.UtcNow));

        return result.ModifiedCount > 0;
    }

    public async Task<List<Order>> GetAllOrdersAsync()
    {
        return await _orders.Find(Builders<Order>.Filter.Empty).SortByDescending(o => o.CreatedAt).ToListAsync();
    }

    public async Task<List<Order>> GetOrdersAssignedToDeliveryAsync(string deliveryPartnerId)
    {
        return await _orders
            .Find(o => o.DeliveryPartnerId == deliveryPartnerId)
            .SortByDescending(o => o.CreatedAt)
            .ToListAsync();
    }

    public async Task<Order?> GetOrderByIdAsync(string orderId)
    {
        return await _orders.Find(o => o.Id == orderId).FirstOrDefaultAsync();
    }

    public async Task<bool> UpdateOrderStatusAsync(string orderId, string status)
    {
        var normalizedStatus = NormalizeStatus(status);
        if (normalizedStatus == null)
            return false;

        var update = Builders<Order>.Update
            .Set(o => o.Status, normalizedStatus)
            .Set(o => o.UpdatedAt, DateTime.UtcNow);

        // The returns window is measured from delivery, so the moment has to be recorded on the
        // transition - there is no other point at which it is knowable. Stamped here rather than
        // in a caller because both the delivery partner's app and the admin dashboard move an
        // order to Delivered, and a window that exists only when one of them did it is worse than
        // no window at all.
        if (normalizedStatus == "Delivered")
        {
            var stamped = await _orders.UpdateOneAsync(
                Builders<Order>.Filter.And(
                    Builders<Order>.Filter.Eq(o => o.Id, orderId),
                    // Only the first delivery counts. Re-marking an order delivered - a repeated
                    // tap, an admin correcting something else - must not push the customer's
                    // returns deadline further out.
                    Builders<Order>.Filter.Eq(o => o.DeliveredAt, null)),
                update.Set(o => o.DeliveredAt, DateTime.UtcNow));

            if (stamped.MatchedCount > 0)
                return true;
        }

        var result = await _orders.UpdateOneAsync(o => o.Id == orderId, update);
        return result.MatchedCount > 0;
    }

    /// <summary>
    /// Recorded once the door payment actually changes hands - a separate action from marking the
    /// order Delivered, since a partner can deliver without collecting (a dispute, no cash on
    /// hand) and that has to stay visible rather than being masked by the delivery status alone.
    ///
    /// Stores what was collected and how, so the order holds that money the way an online order
    /// holds a gateway payment: <see cref="Order.AmountPaid"/> rises by it, and a return can refund
    /// it. The amount is what was still owed - the total less anything already paid against the
    /// order - and it is written only if nothing was collected yet, in the same operation, so a
    /// double tap or the rider and an admin pressing together cannot record the cash twice.
    /// </summary>
    /// <returns>False only when the order does not exist; collecting twice is not an error.</returns>
    public async Task<bool> MarkPaymentCollectedAsync(string orderId, string? via)
    {
        var order = await GetOrderByIdAsync(orderId);
        if (order == null) return false;

        var alreadyHeld = order.WalletAmountApplied + order.Payments.Sum(p => p.Amount) + order.GatewayDiscountTotal;
        var collected = Math.Max(0m, Math.Round(order.TotalAmount - alreadyHeld, 2, MidpointRounding.AwayFromZero));

        var update = Builders<Order>.Update
            .Set(o => o.PaymentStatus, "Collected")
            .Set(o => o.CashCollected, collected)
            .Set(o => o.CashCollectedVia, CollectionMethods.Normalize(via))
            .Set(o => o.CashCollectedAt, DateTime.UtcNow)
            .Set(o => o.UpdatedAt, DateTime.UtcNow);

        await _orders.UpdateOneAsync(
            Builders<Order>.Filter.And(
                Builders<Order>.Filter.Eq(o => o.Id, orderId),
                Builders<Order>.Filter.Eq(o => o.CashCollected, 0m),
                Builders<Order>.Filter.Ne(o => o.PaymentStatus, "Collected")),
            update);

        await RefreshPaymentStateAsync(orderId);
        return true;
    }

    /// <summary>Records wallet credit spent on an order. Payment method and status come along
    /// because a wallet balance covering the whole total settles the order outright, with no
    /// gateway payment to wait on.</summary>
    public async Task<bool> ApplyWalletPaymentAsync(
        string orderId, decimal walletApplied, string paymentMethod, string paymentStatus)
    {
        var update = Builders<Order>.Update
            .Set(o => o.WalletAmountApplied, walletApplied)
            .Set(o => o.AmountPaid, walletApplied)
            .Set(o => o.PaymentMethod, paymentMethod)
            .Set(o => o.PaymentStatus, paymentStatus)
            .Set(o => o.UpdatedAt, DateTime.UtcNow);

        var result = await _orders.UpdateOneAsync(o => o.Id == orderId, update);
        return result.MatchedCount > 0;
    }

    public async Task<bool> SetPaymentSessionAsync(string orderId, string paymentSessionId)
    {
        var update = Builders<Order>.Update
            .Set(o => o.PaymentSessionId, paymentSessionId)
            .Set(o => o.UpdatedAt, DateTime.UtcNow);

        var result = await _orders.UpdateOneAsync(o => o.Id == orderId, update);
        return result.MatchedCount > 0;
    }

    /// <summary>
    /// Records one captured gateway payment. Driven by a verified webhook or an explicit
    /// server-side status query — never by the customer's browser redirect, which proves nothing
    /// about whether the bank approved the charge.
    ///
    /// Idempotent on Cashfree's payment id: the filter refuses to match an order that already
    /// holds that id, so a webhook retry (Cashfree retries until it gets a 2xx) or a repeated
    /// status check records the money once. Returns false when it was already known.
    /// </summary>
    public async Task<bool> TryRecordPaymentAsync(string orderId, OrderPayment payment)
    {
        var alreadyRecorded = Builders<Order>.Filter.ElemMatch(
            o => o.Payments, p => p.CfPaymentId == payment.CfPaymentId);

        var result = await _orders.UpdateOneAsync(
            Builders<Order>.Filter.And(
                Builders<Order>.Filter.Eq(o => o.Id, orderId),
                Builders<Order>.Filter.Not(alreadyRecorded)),
            Builders<Order>.Update
                .Push(o => o.Payments, payment)
                // Kept for at-a-glance display; the Payments list is the record.
                .Set(o => o.CfPaymentId, payment.CfPaymentId)
                .Set(o => o.PaymentInstrument, payment.Instrument)
                .Set(o => o.UpdatedAt, DateTime.UtcNow));

        return result.ModifiedCount > 0;
    }

    /// <summary>
    /// Records a discount the gateway applied to one attempt, so the order stops looking underpaid.
    ///
    /// Idempotent on the gateway order id, for exactly the reason payments are idempotent on the
    /// payment id: reconciliation runs on every status check and every webhook retry, and an offer
    /// re-reported must not accumulate. A zero or negative difference records nothing - only a
    /// genuine shortfall between what the order was raised for and what the customer was charged
    /// is a discount.
    /// </summary>
    public async Task<bool> TryRecordGatewayDiscountAsync(string orderId, string cashfreeOrderId, decimal amount)
    {
        if (amount <= 0m || string.IsNullOrWhiteSpace(cashfreeOrderId))
            return false;

        var alreadyRecorded = Builders<Order>.Filter.ElemMatch(
            o => o.GatewayDiscounts, d => d.CashfreeOrderId == cashfreeOrderId);

        var result = await _orders.UpdateOneAsync(
            Builders<Order>.Filter.And(
                Builders<Order>.Filter.Eq(o => o.Id, orderId),
                Builders<Order>.Filter.Not(alreadyRecorded)),
            Builders<Order>.Update
                .Push(o => o.GatewayDiscounts, new OrderGatewayDiscount
                {
                    CashfreeOrderId = cashfreeOrderId,
                    Amount = Math.Round(amount, 2, MidpointRounding.AwayFromZero),
                })
                .Set(o => o.UpdatedAt, DateTime.UtcNow));

        return result.ModifiedCount > 0;
    }

    /// <summary>Notes another gateway order the customer has been asked to pay, so a later status
    /// check knows to ask Cashfree about it. Without this a top-up is invisible: it lives under a
    /// different gateway order id than the one the order started with.</summary>
    public async Task<bool> AddPaymentAttemptAsync(string orderId, string cashfreeOrderId, decimal amount)
    {
        var update = Builders<Order>.Update
            .Push(o => o.PaymentAttempts, new PaymentAttempt
            {
                CashfreeOrderId = cashfreeOrderId,
                Amount = amount,
            })
            .Set(o => o.UpdatedAt, DateTime.UtcNow);

        var result = await _orders.UpdateOneAsync(o => o.Id == orderId, update);
        return result.MatchedCount > 0;
    }

    /// <summary>Parks a priced-but-unpaid edit against the order. Nothing the customer can see on
    /// the order itself changes until the top-up is paid.</summary>
    public async Task<bool> SetPendingAmendmentAsync(string orderId, OrderAmendment amendment)
    {
        var update = Builders<Order>.Update
            .Set(o => o.PendingAmendment, amendment)
            .Set(o => o.UpdatedAt, DateTime.UtcNow);

        var result = await _orders.UpdateOneAsync(o => o.Id == orderId, update);
        return result.MatchedCount > 0;
    }

    /// <summary>
    /// Removes the pending amendment and hands it back, or returns null if there wasn't one (or
    /// somebody else took it first). The removal and the read are a single atomic operation on
    /// purpose: a webhook and a browser status check routinely arrive at the same moment, and
    /// whichever loses this race must do nothing rather than release the reserved stock a second
    /// time or apply the same changes twice.
    /// </summary>
    /// <param name="cashfreeOrderId">When given, only an amendment awaiting that exact gateway
    /// order is taken — so a callback for a stale top-up can't discard a newer edit.</param>
    public async Task<OrderAmendment?> TryTakeAmendmentAsync(string orderId, string? cashfreeOrderId = null)
    {
        var filter = Builders<Order>.Filter.And(
            Builders<Order>.Filter.Eq(o => o.Id, orderId),
            Builders<Order>.Filter.Ne(o => o.PendingAmendment, null));

        if (cashfreeOrderId != null)
        {
            filter &= Builders<Order>.Filter.Eq(
                "pendingAmendment.cashfreeOrderId", cashfreeOrderId);
        }

        var before = await _orders.FindOneAndUpdateAsync(
            filter,
            Builders<Order>.Update
                .Unset(o => o.PendingAmendment)
                .Set(o => o.UpdatedAt, DateTime.UtcNow),
            new FindOneAndUpdateOptions<Order> { ReturnDocument = ReturnDocument.Before });

        return before?.PendingAmendment;
    }

    /// <summary>Copies a paid-for amendment over the order it belongs to.</summary>
    public Task<bool> ApplyAmendmentAsync(string orderId, OrderAmendment amendment) =>
        UpdateOrderContentsAsync(
            orderId,
            amendment.Items,
            amendment.FullName,
            amendment.Phone,
            amendment.Address,
            amendment.Latitude,
            amendment.Longitude,
            amendment.AddressMapLink,
            amendment.Notes,
            amendment.Subtotal,
            amendment.CouponCode,
            amendment.DiscountPercentage,
            amendment.DiscountAmount,
            amendment.DeliveryCharge,
            amendment.DeliveryDistanceKm,
            amendment.TotalAmount);

    /// <summary>
    /// Splits a refund across the gateway orders that actually captured the money.
    ///
    /// An order's money is not necessarily in one place: the original gateway order takes the
    /// first payment, and every edit that raises the total is charged as its own gateway order,
    /// because a Cashfree order's amount cannot be amended. A refund is raised against a gateway
    /// order, so "refund ₹500 for this order" has to become one call per leg. Sending the whole
    /// amount to the original id — which is what the admin refund endpoint used to do — refunds
    /// too much from the first payment, or is simply rejected, and leaves every top-up untouched.
    ///
    /// Oldest capture first, so the customer's first payment method is the first made whole.
    /// </summary>
    public static List<(string CashfreeOrderId, decimal Amount)> AllocateSourceRefund(Order order, decimal amount)
    {
        var remaining = Math.Round(amount, 2, MidpointRounding.AwayFromZero);
        if (remaining <= 0)
            return [];

        var balances = order.RefundableByGatewayOrder(order.Id!);

        // Capture order, so the legs are refunded in the sequence the customer paid them. An
        // order with no recorded payments falls back to whatever key the balances carry, which is
        // the original gateway order.
        var sequence = order.Payments.Count > 0
            ? order.Payments
                .Select(p => string.IsNullOrWhiteSpace(p.CashfreeOrderId) ? order.Id! : p.CashfreeOrderId)
                .Distinct(StringComparer.Ordinal)
                .Where(balances.ContainsKey)
            : balances.Keys;

        var allocation = new List<(string, decimal)>();
        foreach (var gatewayOrderId in sequence)
        {
            if (remaining <= 0) break;

            var take = Math.Min(balances[gatewayOrderId], remaining);
            if (take <= 0) continue;

            allocation.Add((gatewayOrderId, take));
            remaining = Math.Round(remaining - take, 2, MidpointRounding.AwayFromZero);
        }

        return allocation;
    }

    /// <summary>
    /// Records what the gateway finally decided about a refund, and reports whether this call is
    /// the one that moved it to a terminal failure.
    ///
    /// Creating a refund answers "PENDING", not "SUCCESS" — the acquiring bank can still reject it
    /// afterwards, and the customer's card is then never credited. So the outcome has to be taken
    /// as its own event. The status flip is the atomic claim, exactly as cancelling is: Cashfree
    /// retries webhooks by design, and the caller undoes a bounced refund on the strength of this
    /// returning true, which must happen once.
    /// </summary>
    /// <returns>The refund's amount when this call is the one that recorded a bounce, and null
    /// otherwise — including for a success, an unknown refund id, and a repeat of a bounce
    /// already recorded.</returns>
    public async Task<decimal?> RecordRefundOutcomeAsync(string orderId, string refundId, string? status)
    {
        var reversed =
            string.Equals(status, "FAILED", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(status, "CANCELLED", StringComparison.OrdinalIgnoreCase);

        var order = await GetOrderByIdAsync(orderId);
        var refund = order?.Refunds.FirstOrDefault(r =>
            string.Equals(r.RefundId, refundId, StringComparison.Ordinal));

        if (refund == null)
            return null;

        // Matching on the refund's *current* state as part of the write is what makes this run
        // once. A repeat webhook finds the entry already reversed and matches nothing.
        var filter = Builders<Order>.Filter.And(
            Builders<Order>.Filter.Eq(o => o.Id, orderId),
            Builders<Order>.Filter.ElemMatch(
                o => o.Refunds,
                r => r.RefundId == refundId && r.Status != "FAILED" && r.Status != "CANCELLED"));

        var result = await _orders.UpdateOneAsync(
            filter,
            Builders<Order>.Update
                .Set("refunds.$.status", status)
                .Set(o => o.UpdatedAt, DateTime.UtcNow));

        return reversed && result.ModifiedCount > 0 ? refund.Amount : null;
    }

    /// <summary>Records a refund we sent to the gateway, keyed by its refund id so a retried call
    /// cannot record the same payout twice — the same reason payments are keyed by payment id.</summary>
    public async Task<bool> RecordGatewayRefundAsync(string orderId, OrderRefund refund)
    {
        var result = await _orders.UpdateOneAsync(
            Builders<Order>.Filter.And(
                Builders<Order>.Filter.Eq(o => o.Id, orderId),
                Builders<Order>.Filter.Not(
                    Builders<Order>.Filter.ElemMatch(o => o.Refunds, r => r.RefundId == refund.RefundId))),
            Builders<Order>.Update
                .Push(o => o.Refunds, refund)
                .Set(o => o.UpdatedAt, DateTime.UtcNow));

        return result.ModifiedCount > 0;
    }

    /// <summary>
    /// Claims the right to refund <paramref name="amount"/>, atomically, and reports whether this
    /// call got it. The cap is part of the write: reading what an order holds and then paying out
    /// afterwards lets two refunds issued together each see the full balance and each pay out, so
    /// an order could be refunded past what it ever captured. Only matches while the order still
    /// holds at least that much, and moves it to refunded in the same operation.
    /// </summary>
    public async Task<bool> TryReserveRefundAsync(string orderId, decimal amount)
    {
        if (amount <= 0)
            return false;

        var result = await _orders.UpdateOneAsync(
            Builders<Order>.Filter.And(
                Builders<Order>.Filter.Eq(o => o.Id, orderId),
                Builders<Order>.Filter.Gte(o => o.AmountPaid, amount)),
            Builders<Order>.Update
                .Inc(o => o.AmountRefunded, amount)
                .Inc(o => o.AmountPaid, -amount)
                .Set(o => o.UpdatedAt, DateTime.UtcNow));

        return result.ModifiedCount > 0;
    }

    /// <summary>Hands a reserved refund back when the payout itself failed, so a gateway error
    /// doesn't leave the order permanently believing it refunded money it never sent.</summary>
    public Task ReleaseReservedRefundAsync(string orderId, decimal amount) =>
        _orders.UpdateOneAsync(
            Builders<Order>.Filter.Eq(o => o.Id, orderId),
            Builders<Order>.Update
                .Inc(o => o.AmountRefunded, -amount)
                .Inc(o => o.AmountPaid, amount)
                .Set(o => o.UpdatedAt, DateTime.UtcNow));

    /// <summary>Adds to what has been handed back, so the paid figure falls without any record
    /// of the original capture being rewritten.</summary>
    /// <summary>A refund an admin paid outside the gateway - UPI to the customer's own ID, or cash
    /// at pickup. Counted in the refunded total and, separately, as paid by hand, so the order
    /// never reports it as wallet credit.</summary>
    public async Task<bool> AddRefundedByHandAsync(string orderId, decimal amount)
    {
        var update = Builders<Order>.Update
            .Inc(o => o.AmountRefunded, amount)
            .Inc(o => o.RefundedByHand, amount)
            .Set(o => o.UpdatedAt, DateTime.UtcNow);

        var result = await _orders.UpdateOneAsync(o => o.Id == orderId, update);
        return result.MatchedCount > 0;
    }

    public async Task<bool> AddRefundedAmountAsync(string orderId, decimal amount)
    {
        var update = Builders<Order>.Update
            .Inc(o => o.AmountRefunded, amount)
            .Set(o => o.UpdatedAt, DateTime.UtcNow);

        var result = await _orders.UpdateOneAsync(o => o.Id == orderId, update);
        return result.MatchedCount > 0;
    }

    /// <summary>
    /// Re-derives the paid figure and payment status from the order's own records, and stores
    /// them. Call after anything that changes payments, refunds or the total. "PartiallyPaid"
    /// means money is outstanding, so an admin never mistakes an underpaid order for a settled
    /// one; "Paid" only once what the order holds covers its total.
    /// </summary>
    public async Task<Order?> RefreshPaymentStateAsync(string orderId)
    {
        var order = await GetOrderByIdAsync(orderId);
        if (order == null) return null;

        var amountPaid = order.RecomputeAmountPaid();
        var status = order.PaymentStatus;

        // A cancelled or never-started order keeps whatever status it had; only an order with
        // money against it, or one still awaiting payment, is described in these terms.
        if (!string.Equals(status, "Failed", StringComparison.Ordinal))
        {
            // Settled, not received. A customer who used a gateway offer was charged less than
            // the order was raised for and owes nothing further - comparing the money we received
            // against the order total left those orders stuck at "PartiallyPaid" forever, telling
            // the customer to pay a difference that had already been discounted away.
            var settled = order.SettledAmount;
            status = settled >= order.TotalAmount && settled > 0
                ? "Paid"
                : settled > 0
                    ? "PartiallyPaid"
                    : "Pending";

            // Money taken at the door stays "Collected" for good. A later return refund lowers
            // what the order holds, and reading that as "PartiallyPaid" would tell the rider and
            // the admin that the customer still owes something.
            if (IsCashOnDelivery(order) &&
                (order.CashCollected > 0 || string.Equals(order.PaymentStatus, "Collected", StringComparison.Ordinal)))
            {
                status = "Collected";
            }
        }

        // An order the wallet paid for outright stops being one the moment real money goes through
        // the gateway against it — which is exactly what a top-up on a wallet-paid order is. Left
        // alone it would keep telling the customer it was "paid from wallet" when they had just
        // put part of it on a card, and the admin refund endpoint would refuse to touch gateway
        // money the order really holds.
        var method = order.PaymentMethod;
        if (string.Equals(method, WalletPaymentMethod, StringComparison.Ordinal) && order.Payments.Count > 0)
            method = OnlinePaymentMethod;

        await _orders.UpdateOneAsync(
            o => o.Id == orderId,
            Builders<Order>.Update
                .Set(o => o.AmountPaid, amountPaid)
                .Set(o => o.PaymentStatus, status)
                .Set(o => o.PaymentMethod, method)
                .Set(o => o.UpdatedAt, DateTime.UtcNow));

        order.AmountPaid = amountPaid;
        order.PaymentStatus = status;
        order.PaymentMethod = method;
        return order;
    }

    /// <summary>Queued by a cancellation where the customer asked for their money back on the
    /// original payment method; cleared once an admin actually issues the refund. Null means
    /// nothing is owed back.</summary>
    public async Task<bool> SetRefundPendingAsync(string orderId, decimal? amount)
    {
        var update = Builders<Order>.Update
            .Set(o => o.RefundPendingAmount, amount)
            .Set(o => o.UpdatedAt, DateTime.UtcNow);

        var result = await _orders.UpdateOneAsync(o => o.Id == orderId, update);
        return result.MatchedCount > 0;
    }

    /// <summary>
    /// Moves an order to Cancelled and reports whether <em>this</em> call is the one that did it.
    ///
    /// The check and the write are deliberately a single atomic operation. Everything that
    /// follows a cancellation — restoring stock, crediting the wallet, queueing a refund — must
    /// happen exactly once, and reading the status first and writing it afterwards is not enough:
    /// two requests firing together both read "not cancelled", both pass, and both hand the money
    /// back. Sending a handful of parallel cancels was a way to be refunded several times over.
    /// </summary>
    /// <param name="onlyFromStatuses">When given, the cancellation only happens from one of these
    /// statuses, so the eligibility rule is enforced by the same write that claims the right to
    /// act rather than by a separate read that can go stale in between.</param>
    public async Task<bool> TryCancelAsync(string orderId, IEnumerable<string>? onlyFromStatuses = null)
    {
        var filter = Builders<Order>.Filter.And(
            Builders<Order>.Filter.Eq(o => o.Id, orderId),
            Builders<Order>.Filter.Ne(o => o.Status, "Cancelled"));

        if (onlyFromStatuses is not null)
            filter &= Builders<Order>.Filter.In(o => o.Status, onlyFromStatuses);

        var result = await _orders.UpdateOneAsync(
            filter,
            Builders<Order>.Update
                .Set(o => o.Status, "Cancelled")
                .Set(o => o.UpdatedAt, DateTime.UtcNow));

        return result.ModifiedCount > 0;
    }

    /// <summary>The statuses a customer may still cancel from, for callers that need to enforce
    /// it inside an atomic write rather than as a separate read.</summary>
    public static IReadOnlyCollection<string> CustomerCancellableStatuses => CustomerEditableStatuses;

    /// <summary>Records that a payment definitively failed, along with why. The reason is stored
    /// so the customer is told what actually happened rather than a generic guess.</summary>
    public async Task<bool> MarkPaymentFailedAsync(string orderId, string? reason = null)
    {
        var update = Builders<Order>.Update
            .Set(o => o.PaymentStatus, "Failed")
            .Set(o => o.PaymentFailureReason, reason)
            .Set(o => o.UpdatedAt, DateTime.UtcNow);

        var result = await _orders.UpdateOneAsync(o => o.Id == orderId, update);
        return result.MatchedCount > 0;
    }

    public async Task<bool> AssignDeliveryPartnerAsync(string orderId, string deliveryPartnerId, string deliveryPartnerName)
    {
        var update = Builders<Order>.Update
            .Set(o => o.DeliveryPartnerId, deliveryPartnerId)
            .Set(o => o.DeliveryPartnerName, deliveryPartnerName)
            .Set(o => o.UpdatedAt, DateTime.UtcNow);

        var result = await _orders.UpdateOneAsync(o => o.Id == orderId, update);
        return result.MatchedCount > 0;
    }

    public static string? NormalizeStatus(string status)
    {
        if (string.IsNullOrWhiteSpace(status))
            return null;

        var normalized = status.Trim();
        var matched = AllowedStatuses.FirstOrDefault(s => s.Equals(normalized, StringComparison.OrdinalIgnoreCase));
        return matched;
    }
}
