using MongoDB.Driver;
using OjasApi.Models;

namespace OjasApi.Services;

/// <param name="IsServiceable">False when we don't deliver to this address.</param>
/// <param name="MaxRadiusKm">0 means no radius limit is configured. Only meaningful in the older
/// distance-based mode; pincode pricing has no radius.</param>
/// <param name="PricedByPincode">True when the charge came from the admin's serviceable-pincode
/// list rather than from a map pin. The distinction matters because only one of those two is
/// safe from a browser that lies about where it is.</param>
/// <param name="FreeDeliveryAbove">The items total at which this delivery becomes free. Comes
/// with the quote because it depends on where the order is going: a nearby band is waived sooner
/// than a far one. Every caller decides "free or not" through <see cref="DeliveryQuote.ChargeFor"/>
/// so the preview, the order and an edit can never disagree about it.</param>
public record DeliveryQuote(
    double DistanceKm,
    decimal Charge,
    bool IsFree,
    bool IsServiceable,
    double MaxRadiusKm,
    bool PricedByPincode = false,
    decimal FreeDeliveryAbove = OrderPricing.FreeDeliveryCartThreshold)
{
    /// <summary>What this delivery actually costs on an order whose items come to
    /// <paramref name="itemsTotal"/> (before any coupon - the threshold a customer is shown is
    /// measured against what is in their basket).</summary>
    public decimal ChargeFor(decimal itemsTotal) => itemsTotal >= FreeDeliveryAbove ? 0m : Charge;
}

public class DeliveryChargesService
{
    private readonly IMongoDbService _db;

    public DeliveryChargesService(IMongoDbService db)
    {
        _db = db;
    }

    public async Task<DeliveryCharges?> GetAsync()
    {
        return await _db.DeliveryCharges.Find(_ => true).FirstOrDefaultAsync();
    }

    public async Task<DeliveryCharges> UpsertAsync(DeliveryCharges config)
    {
        config.UpdatedAt = DateTime.UtcNow;
        
        var existing = await GetAsync();
        if (existing == null)
        {
            config.CreatedAt = DateTime.UtcNow;
            await _db.DeliveryCharges.InsertOneAsync(config);
            return config;
        }

        config.Id = existing.Id;
        config.CreatedAt = existing.CreatedAt;
        // Not sent is not "none": keep the bands. Only an explicit empty list removes them.
        config.Zones ??= existing.Zones;
        
        await _db.DeliveryCharges.ReplaceOneAsync(c => c.Id == existing.Id, config);
        return config;
    }

    public const string ZoneDefaultsMigrationId = "delivery-zones-2026-12";

    /// <summary>
    /// Moves the live shop from ₹/km pricing onto the distance bands agreed on 2026-12-14, once.
    ///
    /// One-shot through the migrations ledger for the same reason as the pack-price correction:
    /// the bands are admin-editable, and re-applying the defaults on every boot would silently
    /// undo an owner who changed them. A shop priced by pincode is left alone - that is a choice
    /// made on purpose and the bands would not apply to it anyway. Returns true when it changed
    /// the live configuration.
    /// </summary>
    public async Task<bool> ApplyZoneDefaultsOnceAsync()
    {
        if (await _db.AppMigrations.Find(m => m.Id == ZoneDefaultsMigrationId).AnyAsync())
            return false;

        var config = await GetAsync();
        var changed = false;
        if (config != null && !config.ChargesByPincode && !config.ChargesByZone)
        {
            var zones = DeliveryZone.Defaults();
            await _db.DeliveryCharges.UpdateOneAsync(
                c => c.Id == config.Id,
                Builders<DeliveryCharges>.Update
                    .Set(c => c.Zones, zones)
                    .Set(c => c.MaxDeliveryRadiusKm, zones[^1].UpToKm)
                    .Set(c => c.UpdatedAt, DateTime.UtcNow));
            changed = true;
        }

        // Recorded whether or not anything changed: "considered", not "changed rows". A fresh
        // install with no config yet gets the bands from the admin screen's own defaults.
        await _db.AppMigrations.InsertOneAsync(new AppMigration
        {
            Id = ZoneDefaultsMigrationId,
            Note = changed
                ? "Replaced ₹/km delivery pricing with the 0-5 / 5-12 / 12-25 km bands."
                : "No per-km configuration to move onto bands.",
        });
        return changed;
    }

    /// <summary>
    /// Pulls the six-digit pincode out of a free-text address. Returns null when the address
    /// doesn't state one, which is itself a reason to refuse an order once pincode pricing is
    /// configured.
    ///
    /// Takes the *last* standalone six-digit run, because that is where Indian addresses put the
    /// pincode - and because taking the first would happily match the middle of a phone number
    /// written into the address line. The word boundaries matter for the same reason: a ten-digit
    /// mobile number contains a six-digit substring but no six-digit token.
    /// </summary>
    public static string? PincodeFrom(string? address)
    {
        if (string.IsNullOrWhiteSpace(address))
            return null;

        var matches = PincodePattern.Matches(address);
        return matches.Count > 0 ? matches[^1].Groups[1].Value : null;
    }

    private static readonly System.Text.RegularExpressions.Regex PincodePattern =
        new(@"\b(\d{6})\b", System.Text.RegularExpressions.RegexOptions.Compiled,
            TimeSpan.FromMilliseconds(100));

    /// <summary>
    /// What delivery costs, and whether we deliver there at all.
    ///
    /// Once serviceable pincodes are configured they are the whole answer, and the coordinates
    /// are ignored: they come from the browser, so anything priced off them can be priced to zero
    /// by a crafted request claiming to be standing in the warehouse. The pin stays useful for
    /// the delivery partner's navigation — it just no longer moves money.
    /// </summary>
    public async Task<DeliveryQuote> CalculateDeliveryChargeAsync(
        double latitude, double longitude, string? pincode = null)
    {
        var config = await GetAsync();
        if (config == null || !config.IsActive)
        {
            return new DeliveryQuote(0, 0, true, true, 0);
        }

        if (config.ChargesByPincode)
            return QuoteByPincode(config, pincode, latitude, longitude);

        if (config.ChargesByZone)
            return QuoteByZone(config, latitude, longitude);

        var distanceKm = CalculateDistanceKm(config.WarehouseLatitude, config.WarehouseLongitude, latitude, longitude);
        var maxRadiusKm = config.MaxDeliveryRadiusKm;
        var isServiceable = maxRadiusKm <= 0 || distanceKm <= maxRadiusKm;

        if (!isServiceable)
        {
            return new DeliveryQuote(distanceKm, 0, false, false, maxRadiusKm);
        }

        if (distanceKm <= config.FreeDeliveryUpToKm)
        {
            return new DeliveryQuote(distanceKm, 0, true, true, maxRadiusKm);
        }

        var chargeableKm = distanceKm - config.FreeDeliveryUpToKm;
        var charge = Math.Round((decimal)chargeableKm * config.PerKmChargeAfterFree, 2, MidpointRounding.AwayFromZero);
        return new DeliveryQuote(distanceKm, charge, false, true, maxRadiusKm);
    }

    private static DeliveryQuote QuoteByPincode(
        DeliveryCharges config, string? pincode, double latitude, double longitude)
    {
        // Kept purely so the admin and delivery partner can still see how far it is; it plays no
        // part in what is charged.
        var distanceKm = CalculateDistanceKm(
            config.WarehouseLatitude, config.WarehouseLongitude, latitude, longitude);

        var area = pincode is null
            ? null
            : config.ServiceableAreas.FirstOrDefault(
                a => string.Equals(a.Pincode, pincode, StringComparison.Ordinal));

        if (area is null)
            return new DeliveryQuote(distanceKm, 0, false, false, config.MaxDeliveryRadiusKm, true);

        var charge = area.Charge ?? config.DefaultDeliveryCharge;
        return new DeliveryQuote(
            distanceKm,
            Math.Round(charge, 2, MidpointRounding.AwayFromZero),
            charge <= 0,
            true,
            config.MaxDeliveryRadiusKm,
            true);
    }

    private static DeliveryQuote QuoteByZone(DeliveryCharges config, double latitude, double longitude)
    {
        var distanceKm = CalculateDistanceKm(
            config.WarehouseLatitude, config.WarehouseLongitude, latitude, longitude);

        var zones = config.Zones!.OrderBy(z => z.UpToKm).ToList();
        var radius = zones[^1].UpToKm;
        var zone = zones.FirstOrDefault(z => distanceKm <= z.UpToKm);

        if (zone is null)
            return new DeliveryQuote(distanceKm, 0, false, false, radius, false, 0m);

        var charge = Math.Round(zone.Charge, 2, MidpointRounding.AwayFromZero);
        return new DeliveryQuote(distanceKm, charge, charge <= 0, true, radius, false, zone.FreeAbove);
    }

    // Haversine formula: great-circle distance between two lat/lng points, in kilometers.
    private static double CalculateDistanceKm(double lat1, double lon1, double lat2, double lon2)
    {
        const double earthRadiusKm = 6371;
        var dLat = ToRadians(lat2 - lat1);
        var dLon = ToRadians(lon2 - lon1);

        var a = Math.Sin(dLat / 2) * Math.Sin(dLat / 2) +
                Math.Cos(ToRadians(lat1)) * Math.Cos(ToRadians(lat2)) *
                Math.Sin(dLon / 2) * Math.Sin(dLon / 2);
        var c = 2 * Math.Atan2(Math.Sqrt(a), Math.Sqrt(1 - a));

        return earthRadiusKm * c;
    }

    private static double ToRadians(double degrees) => degrees * Math.PI / 180;
}