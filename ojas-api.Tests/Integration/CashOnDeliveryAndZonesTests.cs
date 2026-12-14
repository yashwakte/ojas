using System.Net;
using System.Net.Http.Json;
using Microsoft.Extensions.DependencyInjection;
using MongoDB.Driver;
using OjasApi.Models;
using OjasApi.Services;
using Shouldly;

namespace OjasApi.Tests.Integration;

/// <summary>
/// The 2026-12-14 conversion changes, end to end through the real API: Pay on Delivery with its
/// three limits, delivery priced by distance band with each band's own free-delivery threshold,
/// the first-order coupon, and the one-time move of the live shop onto the bands.
/// </summary>
[Collection(MongoCollectionFixture.Name)]
public class CashOnDeliveryAndZonesTests : IDisposable
{
    private readonly OjasApiFactory _factory;
    private readonly HttpClient _client;

    public CashOnDeliveryAndZonesTests(MongoRunnerFixture mongo)
    {
        _factory = new OjasApiFactory(mongo);
        _client = _factory.CreateClient();
    }

    public void Dispose()
    {
        _client.Dispose();
        _factory.Dispose();
    }

    // One degree of latitude is about 111.2 km, so these land comfortably inside each band.
    private const double WarehouseLat = 18.0;
    private const double Lng = 73.0;
    private const double ThreeKm = 18.027;   // near band: ₹20, free from ₹199
    private const double EightKm = 18.072;   // middle band: ₹40, free from ₹349
    private const double TwentyKm = 18.18;   // far band: ₹60, free from ₹599
    private const double ThirtyKm = 18.27;   // outside

    private Product _product = null!;
    private string _csrf = null!;

    private async Task SeedAsync(decimal price = 50m)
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
        _product = await _factory.SeedProductAsync(price: price);
        (_, _csrf) = await _client.RegisterAsync(fullName: "Lazy Shopper");
    }

    private List<OrderItemDto> Items(int quantity) =>
        [new(_product.Id!, _product.Name, _product.Price, _product.Weight, quantity)];

    private async Task<HttpResponseMessage> PlaceAsync(
        List<OrderItemDto> items, double lat = ThreeKm, string paymentMethod = "Online", string? coupon = null)
    {
        var request = new PlaceOrderRequest(
            "Lazy Shopper", "9123456789", "Flat 2, Sangvi, Pune - 411027", lat, Lng, "", items,
            CouponCode: coupon, PaymentMethod: paymentMethod);
        var http = new HttpRequestMessage(HttpMethod.Post, "/api/orders") { Content = JsonContent.Create(request) };
        http.AttachCsrf(_csrf);
        return await _client.SendAsync(http);
    }

    private static async Task<OrderResponse> OkOrder(HttpResponseMessage response)
    {
        response.StatusCode.ShouldBe(HttpStatusCode.OK, await response.Content.ReadAsStringAsync());
        return (await response.Content.ReadFromJsonAsync<OrderResponse>())!;
    }

    // ---------------------------------------------------------------- delivery bands

    [Theory]
    [InlineData(ThreeKm, 3, 20)]    // ₹150 near: ₹20
    [InlineData(ThreeKm, 4, 0)]     // ₹200 near: past ₹199, free
    [InlineData(EightKm, 4, 40)]    // ₹200 middle: ₹40
    [InlineData(EightKm, 7, 0)]     // ₹350 middle: past ₹349, free
    [InlineData(TwentyKm, 7, 60)]   // ₹350 far: ₹60
    [InlineData(TwentyKm, 12, 0)]   // ₹600 far: past ₹599, free
    public async Task Delivery_IsTheBandsFlatFee_WaivedAtThatBandsOwnThreshold(double lat, int packs, decimal expectedCharge)
    {
        await SeedAsync();

        var order = await OkOrder(await PlaceAsync(Items(packs), lat));

        order.DeliveryCharge.ShouldBe(expectedCharge);
        order.TotalAmount.ShouldBe(packs * 50m + expectedCharge);
    }

    [Fact]
    public async Task OutsideTheFurthestBand_IsRefused()
    {
        await SeedAsync();

        var response = await PlaceAsync(Items(2), ThirtyKm);

        response.StatusCode.ShouldBe(HttpStatusCode.BadRequest);
        (await response.Content.ReadAsStringAsync()).ShouldContain("outOfRange");
    }

    [Fact]
    public async Task TheQuote_TellsTheCustomerTheirBandsThreshold()
    {
        await SeedAsync();

        var http = new HttpRequestMessage(HttpMethod.Post, "/api/delivery-charges/calculate")
        {
            Content = JsonContent.Create(new DeliveryQuoteRequest(EightKm, Lng)),
        };
        http.AttachCsrf(_csrf);
        var response = await _client.SendAsync(http);
        response.StatusCode.ShouldBe(HttpStatusCode.OK);

        var quote = (await response.Content.ReadFromJsonAsync<DeliveryChargeCalculationResponse>())!;
        quote.Charge.ShouldBe(40m);
        quote.FreeDeliveryAbove.ShouldBe(349m);
        quote.IsServiceable.ShouldBeTrue();
    }

    // ---------------------------------------------------------------- Pay on Delivery

    [Fact]
    public async Task PayOnDelivery_PlacesTheOrder_WithNothingToPayOnline()
    {
        await SeedAsync();

        var order = await OkOrder(await PlaceAsync(Items(3), paymentMethod: "COD"));

        order.PaymentMethod.ShouldBe("COD");
        order.PaymentStatus.ShouldBe("Pending");
        order.PaymentSessionId.ShouldBeNull();
        order.TotalAmount.ShouldBe(170m);
    }

    [Fact]
    public async Task PayOnDelivery_IsRefusedAboveOneThousand()
    {
        await SeedAsync(price: 100m);

        var response = await PlaceAsync(Items(11), paymentMethod: "COD"); // ₹1,100

        response.StatusCode.ShouldBe(HttpStatusCode.BadRequest);
        (await response.Content.ReadAsStringAsync()).ShouldContain("cashOnDeliveryUnavailable");
    }

    [Fact]
    public async Task PayOnDelivery_OneOpenOrderAtATime_ButTheSameBasketTwiceIsTheSameOrder()
    {
        await SeedAsync();

        var first = await OkOrder(await PlaceAsync(Items(3), paymentMethod: "COD"));

        // A double press: the same basket answers with the order that already exists.
        var again = await OkOrder(await PlaceAsync(Items(3), paymentMethod: "COD"));
        again.Id.ShouldBe(first.Id);

        // A different basket while the first is still open is refused.
        var second = await PlaceAsync(Items(5), paymentMethod: "COD");
        second.StatusCode.ShouldBe(HttpStatusCode.BadRequest);
        (await second.Content.ReadAsStringAsync()).ShouldContain("cashOnDeliveryUnavailable");
    }

    [Fact]
    public async Task APayOnDeliveryOrder_IsNeverMistakenForAnUnpaidOnlineOne()
    {
        await SeedAsync();
        var cash = await OkOrder(await PlaceAsync(Items(3), paymentMethod: "COD"));

        // The same basket paid online is a new order with its own payment page, not the cash one
        // handed back as if it were waiting at the gateway.
        var online = await OkOrder(await PlaceAsync(Items(3)));
        online.Id.ShouldNotBe(cash.Id);
        online.PaymentSessionId.ShouldNotBeNullOrWhiteSpace();

        // And it cannot be paid online from My Orders.
        var pay = new HttpRequestMessage(HttpMethod.Post, $"/api/orders/my/{cash.Id}/pay");
        pay.AttachCsrf(_csrf);
        (await _client.SendAsync(pay)).StatusCode.ShouldBe(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task EditingAPayOnDeliveryOrder_AppliesAtOnce_ButNotPastOneThousand()
    {
        await SeedAsync(price: 100m);
        var order = await OkOrder(await PlaceAsync(Items(3), paymentMethod: "COD"));

        async Task<HttpResponseMessage> Edit(int packs)
        {
            var request = new UpdateMyOrderRequest(
                "Lazy Shopper", "9123456789", "Flat 2, Sangvi, Pune - 411027", ThreeKm, Lng, "", Items(packs));
            var http = new HttpRequestMessage(HttpMethod.Put, $"/api/orders/my/{order.Id}") { Content = JsonContent.Create(request) };
            http.AttachCsrf(_csrf);
            return await _client.SendAsync(http);
        }

        var grown = await Edit(5);
        grown.StatusCode.ShouldBe(HttpStatusCode.OK);
        var body = (await grown.Content.ReadFromJsonAsync<UpdateMyOrderResponse>())!;
        body.PaymentSessionId.ShouldBeNull();          // nothing to pay online - it is cash
        body.Order.TotalAmount.ShouldBe(500m);         // free delivery past ₹199

        (await Edit(11)).StatusCode.ShouldBe(HttpStatusCode.BadRequest);
    }

    // ---------------------------------------------------------------- first-order coupon

    [Fact]
    public async Task TheWelcomeOffer_IsForTheFirstPurchaseOnly()
    {
        await SeedAsync();

        (await _client.GetFromJsonAsync<OfferEligibilityResponse>("/api/orders/my/offer-eligibility"))!
            .FirstOrder.ShouldBeTrue();

        var first = await OkOrder(await PlaceAsync(Items(4), paymentMethod: "COD", coupon: "WELCOME10"));
        first.CouponCode.ShouldBe("WELCOME10");
        first.DiscountAmount.ShouldBe(20m);

        (await _client.GetFromJsonAsync<OfferEligibilityResponse>("/api/orders/my/offer-eligibility"))!
            .FirstOrder.ShouldBeFalse();

        // Bought once, so a second order is priced as if no coupon were sent.
        var second = await OkOrder(await PlaceAsync(Items(5), coupon: "WELCOME10"));
        second.CouponCode.ShouldBeNull();
        second.DiscountAmount.ShouldBe(0m);
    }

    [Fact]
    public async Task WalkingAwayFromThePaymentPage_DoesNotSpendTheWelcomeOffer()
    {
        await SeedAsync();

        // Placed online and never paid.
        await OkOrder(await PlaceAsync(Items(4), coupon: "WELCOME10"));

        (await _client.GetFromJsonAsync<OfferEligibilityResponse>("/api/orders/my/offer-eligibility"))!
            .FirstOrder.ShouldBeTrue();
    }

    // ---------------------------------------------------------------- the one-time move

    [Fact]
    public async Task TheLiveShop_MovesOntoBandsOnce_AndAnAdminsLaterChangeSurvivesARestart()
    {
        await _factory.SeedAsync(async db => await db.DeliveryCharges.InsertOneAsync(new DeliveryCharges
        {
            WarehouseAddress = "Sangvi",
            WarehouseLatitude = WarehouseLat,
            WarehouseLongitude = Lng,
            PerKmChargeAfterFree = 15,
            MaxDeliveryRadiusKm = 25,
            IsActive = true,
        }));

        using (var scope = _factory.Services.CreateScope())
        {
            var delivery = scope.ServiceProvider.GetRequiredService<DeliveryChargesService>();
            (await delivery.ApplyZoneDefaultsOnceAsync()).ShouldBeTrue();
            (await delivery.GetAsync())!.Zones!.Count.ShouldBe(3);

            // The owner changes the near band...
            var config = (await delivery.GetAsync())!;
            config.Zones![0].Charge = 15m;
            await delivery.UpsertAsync(config);

            // ...and a restart must not put it back.
            (await delivery.ApplyZoneDefaultsOnceAsync()).ShouldBeFalse();
            (await delivery.GetAsync())!.Zones![0].Charge.ShouldBe(15m);
        }
    }

    [Fact]
    public async Task ASaveThatDoesNotMentionZones_KeepsThem_AndAnEmptyListRemovesThem()
    {
        // An admin page loaded before bands existed sends the warehouse without them. Replacing the
        // whole document with that would quietly put the shop back on ₹15/km.
        await SeedAsync();
        using var scope = _factory.Services.CreateScope();
        var delivery = scope.ServiceProvider.GetRequiredService<DeliveryChargesService>();

        var stale = (await delivery.GetAsync())!;
        stale.Zones = null;
        stale.WarehouseAddress = "Sangvi, renamed";
        await delivery.UpsertAsync(stale);

        var kept = (await delivery.GetAsync())!;
        kept.WarehouseAddress.ShouldBe("Sangvi, renamed");
        kept.Zones!.Count.ShouldBe(3);

        kept.Zones = [];
        await delivery.UpsertAsync(kept);
        (await delivery.GetAsync())!.ChargesByZone.ShouldBeFalse();
    }
}
