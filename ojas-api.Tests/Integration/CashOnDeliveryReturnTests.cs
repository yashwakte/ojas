using System.Net;
using System.Net.Http.Json;
using MongoDB.Driver;
using OjasApi.Models;
using Shouldly;

namespace OjasApi.Tests.Integration;

/// <summary>
/// Returning a Pay-on-delivery order, through the real API and a real database.
///
/// The money on such an order never passed through the gateway, so it cannot go back through it.
/// What these pin down: the door payment is recorded with how it was made, a return is offered
/// only once it is, and the refund goes back the way the customer paid - to their UPI ID, or in
/// cash at pickup - or to the wallet if they would rather. Nothing is recorded as paid back until
/// an admin says they have paid it.
/// </summary>
[Collection(MongoCollectionFixture.Name)]
public class CashOnDeliveryReturnTests : IDisposable
{
    private readonly OjasApiFactory _factory;
    private readonly HttpClient _customer;
    private HttpClient? _admin;
    private string _csrf = null!;
    private string _adminCsrf = null!;
    private Product _product = null!;

    public CashOnDeliveryReturnTests(MongoRunnerFixture mongo)
    {
        _factory = new OjasApiFactory(mongo);
        _customer = _factory.CreateClient();
    }

    public void Dispose()
    {
        _admin?.Dispose();
        _customer.Dispose();
        _factory.Dispose();
    }

    private const double WarehouseLat = 18.0;
    private const double NearLat = 18.027; // about 3 km: ₹20 delivery under ₹199
    private const double Lng = 73.0;

    /// <summary>A Pay-on-delivery order of three ₹50 packs (₹150 + ₹20 delivery), delivered by an
    /// admin, payment not yet recorded.</summary>
    private async Task<OrderResponse> DeliveredCodOrderAsync()
    {
        await _factory.SeedAsync(async db => await db.DeliveryCharges.InsertOneAsync(new DeliveryCharges
        {
            WarehouseAddress = "Test Warehouse",
            WarehouseLatitude = WarehouseLat,
            WarehouseLongitude = Lng,
            IsActive = true,
            Zones = DeliveryZone.Defaults(),
            MaxDeliveryRadiusKm = 25,
        }));
        _product = await _factory.SeedProductAsync(price: 50m);
        (_, _csrf) = await _customer.RegisterAsync(fullName: "Door Payer");

        var place = new HttpRequestMessage(HttpMethod.Post, "/api/orders")
        {
            Content = JsonContent.Create(new PlaceOrderRequest(
                "Door Payer", "9123456789", "Flat 2, Sangvi, Pune - 411027", NearLat, Lng, "",
                [new(_product.Id!, _product.Name, _product.Price, _product.Weight, 3)],
                PaymentMethod: "COD")),
        };
        place.AttachCsrf(_csrf);
        var placed = await _customer.SendAsync(place);
        placed.StatusCode.ShouldBe(HttpStatusCode.OK, await placed.Content.ReadAsStringAsync());
        var order = (await placed.Content.ReadFromJsonAsync<OrderResponse>())!;
        order.TotalAmount.ShouldBe(170m);

        _admin = _factory.CreateClient();
        (_, _adminCsrf) = await _factory.SeedAndLoginAsStaffAsync(_admin, UserRoles.Admin);

        var deliver = new HttpRequestMessage(HttpMethod.Patch, $"/api/orders/admin/{order.Id}/status")
        {
            Content = JsonContent.Create(new UpdateOrderStatusRequest("Delivered")),
        };
        deliver.AttachCsrf(_adminCsrf);
        (await _admin.SendAsync(deliver)).StatusCode.ShouldBe(HttpStatusCode.OK);

        return order;
    }

    private async Task<HttpResponseMessage> CollectAsync(string orderId, string? via)
    {
        var request = new HttpRequestMessage(HttpMethod.Patch, $"/api/orders/admin/{orderId}/payment-collected")
        {
            Content = JsonContent.Create(new MarkPaymentCollectedRequest(via)),
        };
        request.AttachCsrf(_adminCsrf);
        return await _admin!.SendAsync(request);
    }

    private async Task<HttpResponseMessage> RequestReturnAsync(
        string orderId, int quantity, string destination, string? upiId = null)
    {
        var request = new HttpRequestMessage(HttpMethod.Post, "/api/returns/my")
        {
            Content = JsonContent.Create(new CreateReturnRequest(
                orderId, [new ReturnItemRequest(_product.Id!, quantity)], ReturnReasons.Damaged, null,
                destination, upiId)),
        };
        request.AttachCsrf(_csrf);
        return await _customer.SendAsync(request);
    }

    private async Task<ReturnSettlementResponse> WalkToRefundedAsync(string returnId, string? note = null)
    {
        foreach (var step in new[] { ReturnRequestStatuses.Approved, ReturnRequestStatuses.PickedUp })
        {
            var move = new HttpRequestMessage(HttpMethod.Patch, $"/api/returns/admin/{returnId}/status")
            {
                Content = JsonContent.Create(new UpdateReturnStatusRequest(step)),
            };
            move.AttachCsrf(_adminCsrf);
            (await _admin!.SendAsync(move)).StatusCode.ShouldBe(HttpStatusCode.OK);
        }

        var refund = new HttpRequestMessage(HttpMethod.Patch, $"/api/returns/admin/{returnId}/status")
        {
            Content = JsonContent.Create(new UpdateReturnStatusRequest(ReturnRequestStatuses.Refunded, note)),
        };
        refund.AttachCsrf(_adminCsrf);
        var response = await _admin!.SendAsync(refund);
        response.StatusCode.ShouldBe(HttpStatusCode.OK, await response.Content.ReadAsStringAsync());
        return (await response.Content.ReadFromJsonAsync<ReturnSettlementResponse>())!;
    }

    private async Task<Order> StoredOrderAsync(string id)
    {
        Order? order = null;
        await _factory.SeedAsync(async db => order = await db.Orders.Find(o => o.Id == id).FirstOrDefaultAsync());
        return order!;
    }

    private async Task<ReturnEligibilityResponse> EligibilityAsync(string orderId) =>
        (await _customer.GetFromJsonAsync<ReturnEligibilityResponse>($"/api/returns/eligibility/{orderId}"))!;

    // ---------------------------------------------------------------- recording the door payment

    [Fact]
    public async Task BeforeThePaymentIsRecorded_AReturnIsRefused_WithAReasonTheCustomerCanActOn()
    {
        var order = await DeliveredCodOrderAsync();

        var eligibility = await EligibilityAsync(order.Id);

        eligibility.CanRequest.ShouldBeFalse();
        eligibility.Reason!.ShouldContain("call us");
        (await RequestReturnAsync(order.Id, 1, RefundDestinations.Wallet))
            .StatusCode.ShouldBe(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task RecordingTheDoorPayment_MakesTheOrderHoldThatMoney_AndRemembersHow()
    {
        var order = await DeliveredCodOrderAsync();

        var response = await CollectAsync(order.Id, "UPI");
        response.StatusCode.ShouldBe(HttpStatusCode.OK);
        var after = (await response.Content.ReadFromJsonAsync<OrderResponse>())!;

        after.PaymentStatus.ShouldBe("Collected");
        after.AmountPaid.ShouldBe(170m);
        after.CashCollectedVia.ShouldBe(CollectionMethods.Upi);
    }

    [Fact]
    public async Task RecordingItTwice_DoesNotCountTheMoneyTwice()
    {
        var order = await DeliveredCodOrderAsync();

        (await CollectAsync(order.Id, "cash")).StatusCode.ShouldBe(HttpStatusCode.OK);
        (await CollectAsync(order.Id, "upi")).StatusCode.ShouldBe(HttpStatusCode.OK);

        var stored = await StoredOrderAsync(order.Id);
        stored.CashCollected.ShouldBe(170m);
        stored.AmountPaid.ShouldBe(170m);
        // The first record stands: the second tap is not allowed to rewrite how they paid.
        stored.CashCollectedVia.ShouldBe(CollectionMethods.Cash);
    }

    [Fact]
    public async Task TheAdmin_MustSayHowItWasPaid()
    {
        var order = await DeliveredCodOrderAsync();

        (await CollectAsync(order.Id, null)).StatusCode.ShouldBe(HttpStatusCode.BadRequest);
        (await CollectAsync(order.Id, "card")).StatusCode.ShouldBe(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task AnOrderPaidAtTheDoor_CannotBeCancelled_ItIsReturnedInstead()
    {
        var order = await DeliveredCodOrderAsync();
        await _factory.SeedAsync(async db => await db.Orders.UpdateOneAsync(
            o => o.Id == order.Id, Builders<Order>.Update.Set(o => o.Status, "Shipped")));
        (await CollectAsync(order.Id, "cash")).StatusCode.ShouldBe(HttpStatusCode.OK);

        var cancel = new HttpRequestMessage(HttpMethod.Patch, $"/api/orders/admin/{order.Id}/status")
        {
            Content = JsonContent.Create(new UpdateOrderStatusRequest("Cancelled")),
        };
        cancel.AttachCsrf(_adminCsrf);
        var response = await _admin!.SendAsync(cancel);

        response.StatusCode.ShouldBe(HttpStatusCode.BadRequest);
        (await StoredOrderAsync(order.Id)).Status.ShouldBe("Shipped");
    }

    // ---------------------------------------------------------------- where the refund may go

    [Theory]
    [InlineData("upi", new[] { "wallet", "upi" })]
    [InlineData("cash", new[] { "wallet", "cash" })]
    public async Task TheRefundIsOffered_TheWayTheyPaid_OrToTheWallet(string via, string[] expected)
    {
        var order = await DeliveredCodOrderAsync();
        (await CollectAsync(order.Id, via)).StatusCode.ShouldBe(HttpStatusCode.OK);

        var eligibility = await EligibilityAsync(order.Id);

        eligibility.CanRequest.ShouldBeTrue();
        eligibility.RefundOptions.ShouldBe(expected);
        eligibility.Refundable.ShouldBe(170m);
        // A pack's worth back is its own price; the delivery happened and is not refunded.
        eligibility.Items.Single().UnitRefund.ShouldBe(50m);
    }

    [Fact]
    public async Task APaymentRecordedWithoutAMethod_LetsTheCustomerSay()
    {
        var order = await DeliveredCodOrderAsync();
        await _factory.SeedAsync(async db => await db.Orders.UpdateOneAsync(
            o => o.Id == order.Id,
            Builders<Order>.Update
                .Set(o => o.PaymentStatus, "Collected")
                .Set(o => o.CashCollected, 170m)
                .Set(o => o.AmountPaid, 170m)));

        (await EligibilityAsync(order.Id)).RefundOptions.ShouldBe(["wallet", "upi", "cash"]);
    }

    [Fact]
    public async Task ARefundTheGatewayCannotPay_IsRefused()
    {
        var order = await DeliveredCodOrderAsync();
        (await CollectAsync(order.Id, "upi")).StatusCode.ShouldBe(HttpStatusCode.OK);

        (await RequestReturnAsync(order.Id, 1, RefundDestinations.Source))
            .StatusCode.ShouldBe(HttpStatusCode.BadRequest);
        // Nor cash, when they paid by UPI.
        (await RequestReturnAsync(order.Id, 1, RefundDestinations.Cash))
            .StatusCode.ShouldBe(HttpStatusCode.BadRequest);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("9123456789")]
    [InlineData("someone@example.com")]
    [InlineData("no spaces@okaxis")]
    public async Task AUpiRefund_NeedsARealLookingUpiId(string? upiId)
    {
        var order = await DeliveredCodOrderAsync();
        (await CollectAsync(order.Id, "upi")).StatusCode.ShouldBe(HttpStatusCode.OK);

        var response = await RequestReturnAsync(order.Id, 1, RefundDestinations.Upi, upiId);

        response.StatusCode.ShouldBe(HttpStatusCode.BadRequest);
        (await response.Content.ReadAsStringAsync()).ShouldContain("UPI ID");
    }

    // ---------------------------------------------------------------- settling

    [Fact]
    public async Task AUpiRefund_IsRecordedOnlyWhenTheAdminSaysTheyPaidIt_AndNeverAsWalletCredit()
    {
        var order = await DeliveredCodOrderAsync();
        (await CollectAsync(order.Id, "upi")).StatusCode.ShouldBe(HttpStatusCode.OK);

        var raised = await RequestReturnAsync(order.Id, 2, RefundDestinations.Upi, "  Door.Payer@OKAXIS ");
        raised.StatusCode.ShouldBe(HttpStatusCode.OK, await raised.Content.ReadAsStringAsync());
        var request = (await raised.Content.ReadFromJsonAsync<ReturnRequestResponse>())!;
        request.UpiId.ShouldBe("door.payer@okaxis");
        request.RefundAmount.ShouldBe(100m);

        // Collected but not yet refunded: nothing has gone back.
        (await StoredOrderAsync(order.Id)).AmountRefunded.ShouldBe(0m);

        var settlement = await WalkToRefundedAsync(request.Id, "UPI ref 412345678901");

        settlement.RefundedByHand.ShouldBe(100m);
        settlement.WalletCredited.ShouldBe(0m);
        settlement.RefundedToSource.ShouldBe(0m);
        settlement.Request!.Events.Last().Note.ShouldBe("UPI ref 412345678901");

        var stored = await StoredOrderAsync(order.Id);
        stored.AmountRefunded.ShouldBe(100m);
        stored.RefundedByHand.ShouldBe(100m);
        stored.RefundedToWallet.ShouldBe(0m);
        stored.AmountPaid.ShouldBe(70m);
        // Still "Collected": the customer owes nothing, whatever was handed back.
        stored.PaymentStatus.ShouldBe("Collected");

        var wallet = await _customer.GetFromJsonAsync<WalletResponse>("/api/wallet");
        wallet!.Balance.ShouldBe(0m);
    }

    [Fact]
    public async Task ACashRefund_IsHandedBackAtPickup_AndShowsAsPaidByHand()
    {
        var order = await DeliveredCodOrderAsync();
        (await CollectAsync(order.Id, "cash")).StatusCode.ShouldBe(HttpStatusCode.OK);

        var raised = await RequestReturnAsync(order.Id, 3, RefundDestinations.Cash);
        raised.StatusCode.ShouldBe(HttpStatusCode.OK, await raised.Content.ReadAsStringAsync());
        var request = (await raised.Content.ReadFromJsonAsync<ReturnRequestResponse>())!;
        request.UpiId.ShouldBeNull();

        var settlement = await WalkToRefundedAsync(request.Id);

        settlement.RefundedByHand.ShouldBe(150m);
        var mine = await _customer.GetFromJsonAsync<List<OrderResponse>>("/api/orders/my");
        var refreshed = mine!.Single(o => o.Id == order.Id);
        refreshed.RefundedByHand.ShouldBe(150m);
        refreshed.RefundedToWallet.ShouldBe(0m);
        refreshed.AmountRefunded.ShouldBe(150m);
    }

    [Fact]
    public async Task AWalletRefund_OnAPayOnDeliveryOrder_IsCreditedStraightAway()
    {
        var order = await DeliveredCodOrderAsync();
        (await CollectAsync(order.Id, "cash")).StatusCode.ShouldBe(HttpStatusCode.OK);

        var raised = await RequestReturnAsync(order.Id, 1, RefundDestinations.Wallet);
        raised.StatusCode.ShouldBe(HttpStatusCode.OK);
        var request = (await raised.Content.ReadFromJsonAsync<ReturnRequestResponse>())!;

        var settlement = await WalkToRefundedAsync(request.Id);

        settlement.WalletCredited.ShouldBe(50m);
        settlement.RefundedByHand.ShouldBe(0m);
        var wallet = await _customer.GetFromJsonAsync<WalletResponse>("/api/wallet");
        wallet!.Balance.ShouldBe(50m);
    }
}
