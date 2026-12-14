using MongoDB.Bson;
using MongoDB.Bson.Serialization.Attributes;

namespace OjasApi.Models;

public class OrderItem
{
    [BsonElement("productId")]
    public required string ProductId { get; set; }

    [BsonElement("productName")]
    public required string ProductName { get; set; }

    [BsonElement("price")]
    public decimal Price { get; set; }

    [BsonElement("weight")]
    public required string Weight { get; set; }

    [BsonElement("quantity")]
    public int Quantity { get; set; }
}

/// <summary>A gateway order we asked the customer to pay. An order has more than one of these
/// once an edit raises the total: a Cashfree order's amount can't be amended, so the difference
/// is charged as its own gateway order with a suffixed id. Every one of these has to be checked
/// when working out what an order has actually been paid.</summary>
public class PaymentAttempt
{
    [BsonElement("cashfreeOrderId")]
    public required string CashfreeOrderId { get; set; }

    [BsonElement("amount")]
    public decimal Amount { get; set; }

    [BsonElement("createdAt")]
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>One captured payment, keyed by Cashfree's own payment id. That id is the idempotency
/// key: a webhook retry or a repeated status check re-reports the same payment, and recording by
/// id means it lands once. The order's paid total is the sum of these, never a counter that
/// callbacks increment.</summary>
public class OrderPayment
{
    [BsonElement("cfPaymentId")]
    public required string CfPaymentId { get; set; }

    [BsonElement("cashfreeOrderId")]
    public string? CashfreeOrderId { get; set; }

    [BsonElement("amount")]
    public decimal Amount { get; set; }

    /// <summary>Cashfree's payment_group - "upi", "credit_card", "net_banking" and so on.</summary>
    [BsonElement("instrument")]
    public string? Instrument { get; set; }

    [BsonElement("capturedAt")]
    public DateTime CapturedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>A discount the payment gateway applied to one gateway order — a bank offer, a
/// promo code entered on Cashfree's own page, and so on. Keyed by the gateway order id for the
/// same reason payments are keyed by payment id: reconciliation runs repeatedly and must be able
/// to re-report the same offer without it accumulating.</summary>
public class OrderGatewayDiscount
{
    [BsonElement("cashfreeOrderId")]
    public required string CashfreeOrderId { get; set; }

    [BsonElement("amount")]
    public decimal Amount { get; set; }

    [BsonElement("recordedAt")]
    public DateTime RecordedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>
/// A customer's edit that has been priced and sent to the gateway but <em>not paid for yet</em>.
/// It is deliberately held apart from the order's own fields: applying an edit before its top-up
/// is paid leaves an order showing goods the customer never paid for, and no way back if they
/// abandon the payment page. The order keeps showing what was actually bought and paid for until
/// the money lands, at which point this is copied over it (see OrderPaymentOutcomeService).
///
/// Stock for the extra items is reserved while this is live — otherwise the customer could pay
/// for something that sold out while they were on the payment page — and released again if the
/// amendment is discarded or expires.
/// </summary>
public class OrderAmendment
{
    [BsonElement("items")]
    public List<OrderItem> Items { get; set; } = [];

    [BsonElement("fullName")]
    public required string FullName { get; set; }

    [BsonElement("phone")]
    public required string Phone { get; set; }

    [BsonElement("address")]
    public required string Address { get; set; }

    [BsonElement("latitude")]
    public double Latitude { get; set; }

    [BsonElement("longitude")]
    public double Longitude { get; set; }

    [BsonElement("addressMapLink")]
    public string? AddressMapLink { get; set; }

    [BsonElement("notes")]
    public string Notes { get; set; } = string.Empty;

    [BsonElement("subtotal")]
    public decimal Subtotal { get; set; }

    [BsonElement("couponCode")]
    public string? CouponCode { get; set; }

    [BsonElement("discountPercentage")]
    public decimal DiscountPercentage { get; set; }

    [BsonElement("discountAmount")]
    public decimal DiscountAmount { get; set; }

    [BsonElement("deliveryCharge")]
    public decimal DeliveryCharge { get; set; }

    [BsonElement("deliveryDistanceKm")]
    public double DeliveryDistanceKm { get; set; }

    [BsonElement("totalAmount")]
    public decimal TotalAmount { get; set; }

    /// <summary>What the customer must pay for these changes to take effect — the difference
    /// between the amended total and what the order already holds.</summary>
    [BsonElement("topUpAmount")]
    public decimal TopUpAmount { get; set; }

    /// <summary>The gateway order raised for <see cref="TopUpAmount"/>. Also the key that makes
    /// applying and discarding safe against a webhook and a status check racing each other.</summary>
    [BsonElement("cashfreeOrderId")]
    public required string CashfreeOrderId { get; set; }

    [BsonElement("paymentSessionId")]
    public string? PaymentSessionId { get; set; }

    [BsonElement("createdAt")]
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    /// <summary>Past this, the changes are dropped and the reserved stock released, so an
    /// abandoned edit can't hold goods off the shelf indefinitely.</summary>
    [BsonElement("expiresAt")]
    public DateTime ExpiresAt { get; set; }

    public bool HasExpired => DateTime.UtcNow >= ExpiresAt;
}

/// <summary>One refund we sent back to the original payment method, keyed by the refund id we
/// generated for it. Recorded per <em>gateway order</em> rather than only as an order-wide total,
/// because the money an order holds can be spread across several gateway orders — the original
/// plus one per top-up — and a refund has to be raised against the gateway order that actually
/// captured it. Without this the allocator could not tell how much of each leg was still
/// refundable, and a second refund would try to take it out of the first leg all over again.</summary>
public class OrderRefund
{
    /// <summary>The id we generated and sent to the gateway. Unique per attempt, and the
    /// idempotency key that stops a retried call recording the same refund twice.</summary>
    [BsonElement("refundId")]
    public required string RefundId { get; set; }

    /// <summary>The gateway order this refund was raised against — the original order id, or a
    /// suffixed top-up id.</summary>
    [BsonElement("cashfreeOrderId")]
    public required string CashfreeOrderId { get; set; }

    [BsonElement("amount")]
    public decimal Amount { get; set; }

    /// <summary>Whatever the gateway last reported - "PENDING", "ONHOLD", "SUCCESS", "FAILED",
    /// "CANCELLED". Creating a refund answers PENDING, not SUCCESS: the acquiring bank can still
    /// reject it days later, which is what <see cref="IsReversed"/> is for.</summary>
    [BsonElement("status")]
    public string? Status { get; set; }

    /// <summary>The bank refused this refund, so the money never reached the customer and the
    /// order still holds it. Such a refund must stop counting against what is refundable, or the
    /// order would go on believing it handed back money it still has.</summary>
    public bool IsReversed =>
        string.Equals(Status, "FAILED", StringComparison.OrdinalIgnoreCase) ||
        string.Equals(Status, "CANCELLED", StringComparison.OrdinalIgnoreCase);

    [BsonElement("createdAt")]
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

public class Order
{
    [BsonId]
    [BsonRepresentation(BsonType.ObjectId)]
    public string? Id { get; set; }

    [BsonElement("userId")]
    public string? UserId { get; set; }

    [BsonElement("fullName")]
    public required string FullName { get; set; }

    [BsonElement("phone")]
    public required string Phone { get; set; }

    [BsonElement("address")]
    public required string Address { get; set; }

    [BsonElement("latitude")]
    public double Latitude { get; set; }

    [BsonElement("longitude")]
    public double Longitude { get; set; }

    [BsonElement("addressMapLink")]
    public string? AddressMapLink { get; set; }

    [BsonElement("notes")]
    public string Notes { get; set; } = string.Empty;

    [BsonElement("items")]
    public List<OrderItem> Items { get; set; } = [];

    [BsonElement("subtotal")]
    public decimal Subtotal { get; set; }

    /// <summary>Null when no coupon was applied (or the one requested didn't validate).</summary>
    [BsonElement("couponCode")]
    public string? CouponCode { get; set; }

    [BsonElement("discountPercentage")]
    public decimal DiscountPercentage { get; set; }

    [BsonElement("discountAmount")]
    public decimal DiscountAmount { get; set; }

    [BsonElement("deliveryCharge")]
    public decimal DeliveryCharge { get; set; }

    [BsonElement("deliveryDistanceKm")]
    public double DeliveryDistanceKm { get; set; }

    [BsonElement("totalAmount")]
    public decimal TotalAmount { get; set; }

    [BsonElement("status")]
    public string Status { get; set; } = "Pending";

    /// <summary>"Cashfree" for an order paid online, "COD" for Pay on delivery (retired in 2026
    /// and brought back on 2026-12-14), "Wallet" when credit covered the whole total.</summary>
    [BsonElement("paymentMethod")]
    public string PaymentMethod { get; set; } = "Cashfree";

    [BsonElement("paymentStatus")]
    public string PaymentStatus { get; set; } = "Pending";

    /// <summary>How the customer actually paid, from Cashfree's payment_group - "upi",
    /// "credit_card", "net_banking", "wallet" and so on. Null until a payment succeeds.</summary>
    [BsonElement("paymentInstrument")]
    public string? PaymentInstrument { get; set; }

    /// <summary>
    /// What a Pay-on-delivery customer actually handed over at the door, recorded when the rider
    /// (or an admin) marks the payment collected. Zero until then, and always zero on an order paid
    /// online.
    ///
    /// It counts towards <see cref="AmountPaid"/> exactly as a gateway payment does, which is what
    /// lets a delivered COD order be returned: before this existed the order looked as though it
    /// held no money at all, so there was nothing a return could give back.
    /// </summary>
    [BsonElement("cashCollected")]
    public decimal CashCollected { get; set; }

    /// <summary>How the door payment was made - <see cref="CollectionMethods.Upi"/> or
    /// <see cref="CollectionMethods.Cash"/>. A return's refund goes back the same way, so this is
    /// the field that decides whether we ask the customer for a UPI ID or hand cash back at
    /// pickup. Null on orders collected before it was recorded.</summary>
    [BsonElement("cashCollectedVia")]
    public string? CashCollectedVia { get; set; }

    [BsonElement("cashCollectedAt")]
    public DateTime? CashCollectedAt { get; set; }

    /// <summary>Set on a failed order when the customer retried it, naming the order placed in
    /// its stead. The customer's own list hides it from then on: they care about the live attempt,
    /// not a trail of dead ones. Admins still see everything, since support does need the trail.
    /// </summary>
    [BsonElement("replacedByOrderId")]
    public string? ReplacedByOrderId { get; set; }

    /// <summary>Why the payment failed, in the gateway's own words where it gave any. Shown to the
    /// customer verbatim: "your payment was declined by your bank" is a lie when they simply
    /// closed the page, and a customer who can't tell which happened can't tell what to do next.
    /// Null unless <see cref="PaymentStatus"/> is "Failed".</summary>
    [BsonElement("paymentFailureReason")]
    public string? PaymentFailureReason { get; set; }

    /// <summary>Gateway orders we've asked the customer to pay — the original, plus one per
    /// top-up. Checking payment status means checking all of these.</summary>
    [BsonElement("paymentAttempts")]
    public List<PaymentAttempt> PaymentAttempts { get; set; } = [];

    /// <summary>Every captured gateway payment, keyed by Cashfree's payment id so a retried
    /// webhook or a repeated status check can't record the same money twice.</summary>
    [BsonElement("payments")]
    public List<OrderPayment> Payments { get; set; } = [];

    /// <summary>Discounts the gateway itself applied, keyed by the gateway order they belong to
    /// so a repeated status check cannot count the same offer twice.
    ///
    /// A Cashfree offer is settled between the customer, the bank and Cashfree - the customer is
    /// charged less than we asked for, and Cashfree still reports the gateway order as PAID.
    /// Summing what the customer was charged therefore understates what the order is settled for,
    /// which is why an order paid with an offer used to stick at "PartiallyPaid" forever, quietly
    /// telling the customer they still owed the difference.</summary>
    [BsonElement("gatewayDiscounts")]
    public List<OrderGatewayDiscount> GatewayDiscounts { get; set; } = [];

    /// <summary>Total discount the gateway applied across every attempt on this order.</summary>
    public decimal GatewayDiscountTotal =>
        Math.Round(GatewayDiscounts.Sum(d => d.Amount), 2, MidpointRounding.AwayFromZero);

    /// <summary>
    /// What the order is settled for: money we received, plus anything the gateway discounted on
    /// our behalf. This - not <see cref="AmountPaid"/> - is what decides whether the customer
    /// still owes anything, because a customer who used a gateway offer owes nothing further even
    /// though less money changed hands.
    /// </summary>
    public decimal SettledAmount =>
        Math.Round(AmountPaid + GatewayDiscountTotal, 2, MidpointRounding.AwayFromZero);

    /// <summary>Every refund sent back to the original payment method, keyed by refund id.
    /// Wallet credits are not in here — nothing leaves the business for those — so this is
    /// specifically what the gateway has been asked to hand back, and it is what tells the
    /// allocator how much of each gateway order is still refundable.</summary>
    [BsonElement("refunds")]
    public List<OrderRefund> Refunds { get; set; } = [];

    /// <summary>What each gateway order still has refundable on it: everything it captured, less
    /// everything already refunded against it. A gateway offer is deliberately not counted — the
    /// discount was never our money, so it can never be handed back, and neither is the
    /// wallet-funded share, which has no card behind it to refund to.</summary>
    public Dictionary<string, decimal> RefundableByGatewayOrder(string fallbackGatewayOrderId)
    {
        // An order that holds gateway money but records no individual payments predates payments
        // being recorded one by one. There is only one place that money can have come from — the
        // original gateway order, whose id is the order's own — so it is refundable rather than
        // stranded. Measured against what the order still holds rather than against the refund
        // records, because reserving a refund already lowers that figure.
        if (Payments.Count == 0)
        {
            var legacy = Math.Round(AmountPaid - WalletAmountApplied, 2, MidpointRounding.AwayFromZero);
            return legacy > 0
                ? new Dictionary<string, decimal>(StringComparer.Ordinal) { [fallbackGatewayOrderId] = legacy }
                : new Dictionary<string, decimal>(StringComparer.Ordinal);
        }

        var balances = new Dictionary<string, decimal>(StringComparer.Ordinal);

        foreach (var payment in Payments)
        {
            // Payments recorded before top-ups existed carry no gateway order id; they can only
            // have come from the original gateway order.
            var key = string.IsNullOrWhiteSpace(payment.CashfreeOrderId)
                ? fallbackGatewayOrderId
                : payment.CashfreeOrderId;
            balances.TryGetValue(key, out var current);
            balances[key] = current + payment.Amount;
        }

        foreach (var refund in Refunds)
        {
            // A refund the bank bounced gave nothing back, so the money is refundable again.
            if (refund.IsReversed) continue;

            balances.TryGetValue(refund.CashfreeOrderId, out var current);
            balances[refund.CashfreeOrderId] = current - refund.Amount;
        }

        return balances
            .Where(kv => Math.Round(kv.Value, 2, MidpointRounding.AwayFromZero) > 0)
            .ToDictionary(kv => kv.Key, kv => Math.Round(kv.Value, 2, MidpointRounding.AwayFromZero), StringComparer.Ordinal);
    }

    /// <summary>Total handed back so far — wallet credits and refunds to the original payment
    /// method alike. Kept separate from the captured figure so neither has to be overwritten.</summary>
    [BsonElement("amountRefunded")]
    public decimal AmountRefunded { get; set; }

    /// <summary>The share of <see cref="AmountRefunded"/> an admin paid back outside the gateway:
    /// a UPI transfer to the customer's own UPI ID, or cash handed over when a return was picked
    /// up. Only Pay-on-delivery money goes this way - there is no gateway payment to reverse.
    /// Counted separately so it is never mistaken for wallet credit.</summary>
    [BsonElement("refundedByHand")]
    public decimal RefundedByHand { get; set; }

    /// <summary>
    /// How much of <see cref="AmountRefunded"/> went back to the original payment method.
    ///
    /// Derived from the refund records rather than counted separately, so it cannot drift from
    /// them. Refunds the bank bounced are excluded for the same reason they are excluded from
    /// what is refundable: nothing reached the customer.
    /// </summary>
    public decimal RefundedToSource =>
        Math.Round(Refunds.Where(r => !r.IsReversed).Sum(r => r.Amount), 2, MidpointRounding.AwayFromZero);

    /// <summary>The rest of what was handed back, which went to the customer's Ojas wallet — the
    /// wallet-funded share of any cancellation always does, and so does the whole refund when a
    /// cancelling customer picks wallet credit.
    ///
    /// A cancellation can easily split both ways at once (a part-wallet order cancelled to source
    /// hands the wallet share back to the wallet and the rest to the card), and one total cannot
    /// say that. The customer has to be told which money went where, or "₹220 refunded" leaves
    /// them looking for ₹220 on a card statement that will only ever show ₹20.</summary>
    public decimal RefundedToWallet =>
        Math.Round(AmountRefunded - RefundedToSource - RefundedByHand, 2, MidpointRounding.AwayFromZero);

    /// <summary>What this order currently holds: wallet credit spent, plus every captured
    /// gateway payment, minus everything handed back. Derived from the records above rather than
    /// incremented by callbacks — see <see cref="RecomputeAmountPaid"/>. Persisted so queries and
    /// the API don't have to re-derive it.</summary>
    [BsonElement("amountPaid")]
    public decimal AmountPaid { get; set; }

    /// <summary>The single place the paid figure is worked out, so it can't drift.</summary>
    public decimal RecomputeAmountPaid() =>
        AmountPaid = Math.Round(
            WalletAmountApplied + Payments.Sum(p => p.Amount) + CashCollected - AmountRefunded,
            2,
            MidpointRounding.AwayFromZero);

    /// <summary>How much of this order was paid from wallet balance. On cancellation this
    /// portion always returns to the wallet, whatever the customer chooses for the rest.</summary>
    [BsonElement("walletAmountApplied")]
    public decimal WalletAmountApplied { get; set; }

    /// <summary>Set when a cancelling customer asked for their money back on the original
    /// payment method rather than as wallet credit. An admin confirms it from the dashboard —
    /// a customer action must never move real money on its own. Wallet refunds don't appear
    /// here at all: nothing leaves the business, so they're credited immediately.</summary>
    [BsonElement("refundPendingAmount")]
    public decimal? RefundPendingAmount { get; set; }

    /// <summary>An edit the customer has made but not yet paid the difference for. Null whenever
    /// the order is settled — the order's own fields are always what has actually been paid for,
    /// never a proposal.</summary>
    [BsonElement("pendingAmendment")]
    public OrderAmendment? PendingAmendment { get; set; }

    /// <summary>Cashfree's payment_session_id for this order - the frontend's checkout SDK
    /// needs it to open the hosted payment page. Null for COD orders.</summary>
    [BsonElement("paymentSessionId")]
    public string? PaymentSessionId { get; set; }

    /// <summary>Cashfree's own payment identifier, recorded once a PAYMENT_SUCCESS_WEBHOOK
    /// confirms the charge - kept for reconciliation and as the audit trail behind a refund.</summary>
    [BsonElement("cfPaymentId")]
    public string? CfPaymentId { get; set; }

    [BsonElement("deliveryPartnerId")]
    public string? DeliveryPartnerId { get; set; }

    [BsonElement("deliveryPartnerName")]
    public string? DeliveryPartnerName { get; set; }

    [BsonElement("createdAt")]
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    [BsonElement("updatedAt")]
    public DateTime? UpdatedAt { get; set; }

    /// <summary>
    /// When this order became Delivered, stamped once on the transition and never moved again.
    ///
    /// The returns window is measured from here, which is why it cannot be derived from
    /// <see cref="UpdatedAt"/>: that moves whenever anybody touches the order — an admin
    /// reassigning a delivery partner, a late webhook, a refund — and a returns deadline that
    /// slides forward every time support opens the record is not a deadline at all.
    /// </summary>
    [BsonElement("deliveredAt")]
    public DateTime? DeliveredAt { get; set; }

    /// <summary>
    /// The moment the returns clock starts for this order.
    ///
    /// Orders delivered before <see cref="DeliveredAt"/> existed have no stamp, and refusing
    /// every one of them a return would punish the customer for our migration. They fall back to
    /// the last time the order was touched, which for a delivered-and-finished order is in
    /// practice its delivery; the fallback can only ever be later than the real delivery, so it
    /// is generous to the customer rather than the other way round.
    /// </summary>
    public DateTime ReturnWindowStartsAt => DeliveredAt ?? UpdatedAt ?? CreatedAt;
}

/// <summary>How a Pay-on-delivery customer paid at the door.</summary>
public static class CollectionMethods
{
    public const string Upi = "upi";
    public const string Cash = "cash";

    public static string? Normalize(string? value) =>
        value?.Trim().ToLowerInvariant() switch
        {
            Upi => Upi,
            Cash => Cash,
            _ => null,
        };
}
