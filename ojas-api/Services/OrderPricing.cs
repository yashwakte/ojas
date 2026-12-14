namespace OjasApi.Services;

/// <summary>A discount the customer must explicitly pick at checkout - never applied
/// automatically. <see cref="MinCartValue"/> is the eligibility gate, <see cref="MaxDiscount"/>
/// caps the rupees a percentage can take off (null = no cap), and <see cref="FirstOrderOnly"/>
/// limits it to an account's first purchase.</summary>
public record Coupon(
    string Code,
    string Title,
    decimal DiscountPercentage,
    decimal MinCartValue,
    decimal? MaxDiscount = null,
    bool FirstOrderOnly = false);

/// <summary>Coupon catalog and the fallback free-delivery rule. Delivery itself is priced per
/// distance band (see <see cref="DeliveryQuote.ChargeFor"/>); the threshold here only applies to
/// a shop still configured per km or by pincode.</summary>
public static class OrderPricing
{
    /// <summary>
    /// Agreed with the owner 2026-12-14. Ojas packs sell for ₹25-115, so the old SAVE5 at ₹1,000
    /// and SAVE10 at ₹2,000 asked for 16 or more packs and nobody could reach them. WELCOME10 is
    /// the hook for first-time visitors from Instagram; SAVE5 rewards a basket past the furthest
    /// free-delivery band. One coupon per order. Mirrored in the frontend's constants/pricing.ts.
    /// </summary>
    public static readonly IReadOnlyList<Coupon> Coupons =
    [
        new Coupon("WELCOME10", "10% off your first order", 10m, 199m, MaxDiscount: 50m, FirstOrderOnly: true),
        new Coupon("SAVE5", "Flat 5% Off", 5m, 599m),
    ];

    public const decimal FreeDeliveryCartThreshold = 500m;

    /// <summary>
    /// The smallest amount the payment gateway will accept. Cashfree refuses anything below this
    /// with <c>order_amount_invalid</c>, verified against its sandbox: ₹0.99 is rejected and ₹1.00
    /// is accepted.
    ///
    /// It lives here because three separate flows can compute a sub-rupee amount and try to charge
    /// it — a wallet balance that leaves a few paise outstanding, an edit whose coupon change makes
    /// the top-up tiny, and an order left a few paise short by a gateway offer. Each one produced
    /// an order that could never be paid: created, holding stock, and answering the customer with
    /// a failure they could do nothing about.
    /// </summary>
    public const decimal MinimumGatewayAmount = 1m;

    /// <summary>Whether an outstanding balance is worth sending to the gateway at all. Anything
    /// under the minimum cannot be charged, and refusing to move on from it strands the customer
    /// on an order they are unable to complete — so it settles rather than blocking. The most this
    /// can ever forgive is 99 paise.</summary>
    public static bool IsChargeable(decimal amount) => amount >= MinimumGatewayAmount;

    /// <summary>Validates the coupon server-side against the current subtotal - an unknown
    /// code, one whose minimum cart value is no longer met, or a first-order coupon on an account
    /// that has already bought is silently ignored rather than rejected, since the frontend only
    /// ever sends a code from its own button list (never free-typed) and hides what it knows the
    /// customer cannot use, so a mismatch here only happens if something changed after the pick.</summary>
    public static (decimal Percentage, decimal Amount, string? Code) ApplyCoupon(
        string? couponCode, decimal subtotal, bool isFirstOrder = false)
    {
        if (string.IsNullOrWhiteSpace(couponCode))
            return (0m, 0m, null);

        var coupon = Coupons.FirstOrDefault(c => c.Code.Equals(couponCode, StringComparison.OrdinalIgnoreCase));
        if (coupon is null || subtotal < coupon.MinCartValue)
            return (0m, 0m, null);

        if (coupon.FirstOrderOnly && !isFirstOrder)
            return (0m, 0m, null);

        var amount = Math.Round(subtotal * coupon.DiscountPercentage / 100m, 2, MidpointRounding.AwayFromZero);
        if (coupon.MaxDiscount is { } cap && amount > cap)
            amount = cap;
        return (coupon.DiscountPercentage, amount, coupon.Code);
    }

    /// <summary>The most a Pay-on-Delivery order may come to. Cash is collected by our own rider,
    /// so this bounds what one refused order at the door can cost us in goods and a wasted trip.</summary>
    public const decimal MaxCashOnDeliveryTotal = 1000m;

    public static bool QualifiesForFreeDelivery(decimal subtotal) => subtotal >= FreeDeliveryCartThreshold;
}
