using OjasApi.Services;
using Shouldly;

namespace OjasApi.Tests.Services;

public class OrderPricingTests
{
    [Theory]
    [InlineData("SAVE5", 598.99, 0, 0, null)]
    [InlineData("SAVE5", 599, 5, 29.95, "SAVE5")]
    [InlineData("SAVE5", 1500, 5, 75, "SAVE5")]
    [InlineData("save5", 1500, 5, 75, "SAVE5")] // case-insensitive, since it's a fixed button-driven pick, not free text
    [InlineData("SAVE10", 5000, 0, 0, null)] // retired 2026-12-14 - an old code is simply ignored
    [InlineData("NOT-A-CODE", 5000, 0, 0, null)]
    [InlineData(null, 5000, 0, 0, null)]
    public void ApplyCoupon_ValidatesCodeAndMinimumServerSide(string? code, decimal subtotal, decimal expectedPercentage, decimal expectedAmount, string? expectedCode)
    {
        var (percentage, amount, appliedCode) = OrderPricing.ApplyCoupon(code, subtotal);

        percentage.ShouldBe(expectedPercentage);
        amount.ShouldBe(expectedAmount);
        appliedCode.ShouldBe(expectedCode);
    }

    [Theory]
    [InlineData(198.99, true, 0, null)]       // under its minimum
    [InlineData(199, true, 19.9, "WELCOME10")]
    [InlineData(400, true, 40, "WELCOME10")]
    [InlineData(800, true, 50, "WELCOME10")]  // 10% would be ₹80 - capped at ₹50
    [InlineData(400, false, 0, null)]         // the account has bought before
    public void Welcome10_IsFirstOrderOnly_AndCappedAtFifty(decimal subtotal, bool isFirstOrder, decimal expectedAmount, string? expectedCode)
    {
        var (_, amount, appliedCode) = OrderPricing.ApplyCoupon("WELCOME10", subtotal, isFirstOrder);

        amount.ShouldBe(expectedAmount);
        appliedCode.ShouldBe(expectedCode);
    }

    [Theory]
    [InlineData(198.99, 20)]
    [InlineData(199, 0)]
    public void ADeliveryQuote_IsWaivedAtItsOwnBandsThreshold(decimal itemsTotal, decimal expectedCharge)
    {
        var nearBand = new DeliveryQuote(3.2, 20m, false, true, 25, false, 199m);

        nearBand.ChargeFor(itemsTotal).ShouldBe(expectedCharge);
    }

    [Theory]
    [InlineData(499.99, false)]
    [InlineData(500, true)]
    [InlineData(1000, true)]
    public void QualifiesForFreeDelivery_ThresholdIsInclusive(decimal subtotal, bool expected)
    {
        OrderPricing.QualifiesForFreeDelivery(subtotal).ShouldBe(expected);
    }

    /// <summary>Verified against Cashfree's sandbox: ₹0.99 comes back
    /// <c>order_amount_invalid</c> and ₹1.00 is accepted.</summary>
    [Theory]
    [InlineData(0.01, false)]
    [InlineData(0.99, false)]
    [InlineData(1, true)]
    [InlineData(200.50, true)]
    public void IsChargeable_MatchesWhatTheGatewayWillActuallyAccept(decimal amount, bool expected)
    {
        OrderPricing.IsChargeable(amount).ShouldBe(expected);
    }

    /// <summary>
    /// The wallet must never leave a remainder the gateway refuses.
    ///
    /// This is a real failure, not a theoretical one: an order for ₹200.50 against a ₹200 balance
    /// left ₹0.50 to charge, Cashfree rejected it as <c>order_amount_invalid</c>, and the customer
    /// got a created order holding stock that they could never pay for. A balance lands on an odd
    /// figure exactly when a refund has put it there — which is what cancelling and re-ordering
    /// does, so the window is narrower than it is rare.
    ///
    /// It is always resolved by spending *less* credit, so nobody is charged more than the order.
    /// </summary>
    [Theory]
    // Nothing to adjust: the balance covers the whole thing.
    [InlineData(500, 200.50, 200.50, 0)]
    // Would have left 50 paise for the gateway; holds back enough to leave a payable rupee.
    [InlineData(200, 200.50, 199.50, 1)]
    // Would have left a single paisa.
    [InlineData(200.49, 200.50, 199.50, 1)]
    // Comfortably above the minimum already.
    [InlineData(100, 200.50, 100, 100.50)]
    // No balance at all.
    [InlineData(0, 200.50, 0, 200.50)]
    public void ApplicableAmount_NeverLeavesAnUnchargeableRemainder(
        decimal balance, decimal orderTotal, decimal expectedApplied, decimal expectedDue)
    {
        var applied = WalletService.ApplicableAmount(balance, orderTotal);

        applied.ShouldBe(expectedApplied);
        (orderTotal - applied).ShouldBe(expectedDue);

        // The property that actually matters, stated directly: whatever is left is either nothing
        // or something Cashfree will take.
        var due = orderTotal - applied;
        (due == 0 || OrderPricing.IsChargeable(due)).ShouldBeTrue($"₹{due} cannot be charged.");

        // And never more credit than the order is worth.
        applied.ShouldBeLessThanOrEqualTo(orderTotal);
        applied.ShouldBeLessThanOrEqualTo(balance);
    }
}
