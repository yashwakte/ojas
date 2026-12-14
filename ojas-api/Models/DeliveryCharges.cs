using MongoDB.Bson;
using MongoDB.Bson.Serialization.Attributes;

namespace OjasApi.Models;

/// <summary>
/// A pincode Ojas delivers to, and what delivery there costs. Charging by pincode rather than by
/// distance from a map pin is deliberate: the pin comes from the browser, so anything priced off
/// it can be priced to zero by a crafted request. A pincode is stated in the address, checked
/// against this list on the server, and verifiable at the door.
/// </summary>
public class ServiceableArea
{
    /// <summary>Six digits, e.g. "411014".</summary>
    [BsonElement("pincode")]
    public required string Pincode { get; set; }

    /// <summary>What delivery to this pincode costs, before the free-delivery cart threshold
    /// waives it. Null means fall back to <see cref="DeliveryCharges.DefaultDeliveryCharge"/>.</summary>
    [BsonElement("charge")]
    public decimal? Charge { get; set; }

    /// <summary>For the admin's own reference — "Kharadi", "Viman Nagar".</summary>
    [BsonElement("label")]
    public string? Label { get; set; }
}

/// <summary>
/// One distance band: everything up to <see cref="UpToKm"/> from the warehouse (and beyond the
/// previous band) is charged <see cref="Charge"/>, waived once the items reach
/// <see cref="FreeAbove"/>.
/// </summary>
public class DeliveryZone
{
    [BsonElement("upToKm")]
    public double UpToKm { get; set; }

    [BsonElement("charge")]
    public decimal Charge { get; set; }

    /// <summary>The items total at which delivery to this band becomes free.</summary>
    [BsonElement("freeAbove")]
    public decimal FreeAbove { get; set; }

    /// <summary>The bands agreed with the owner on 2026-12-14, from the cost of a two-wheeler
    /// round trip (about ₹6 per km of distance plus ₹10 handling) against a 28% margin after
    /// gateway fees: each threshold is at or above the order size that pays for its own delivery.</summary>
    public static List<DeliveryZone> Defaults() =>
    [
        new() { UpToKm = 5, Charge = 20m, FreeAbove = 199m },
        new() { UpToKm = 12, Charge = 40m, FreeAbove = 349m },
        new() { UpToKm = 25, Charge = 60m, FreeAbove = 599m },
    ];
}

// Tolerates fields a newer build wrote. Without it, a rollback to a build that predates a field
// (zones, 2026-12-14) cannot read the one delivery document and every checkout fails.
[BsonIgnoreExtraElements]
public class DeliveryCharges
{
    [BsonId]
    [BsonRepresentation(BsonType.ObjectId)]
    public string? Id { get; set; }

    [BsonElement("warehouseAddress")]
    public required string WarehouseAddress { get; set; }

    [BsonElement("warehouseLatitude")]
    public double WarehouseLatitude { get; set; }

    [BsonElement("warehouseLongitude")]
    public double WarehouseLongitude { get; set; }

    [BsonElement("freeDeliveryUpToKm")]
    public double FreeDeliveryUpToKm { get; set; }

    [BsonElement("perKmChargeAfterFree")]
    public decimal PerKmChargeAfterFree { get; set; }

    // Serviceable radius from the warehouse. Orders pinned beyond this are
    // refused outright, which is how the Pune-only restriction is enforced.
    // 0 or less means "no limit", so existing configs keep working unchanged.
    [BsonElement("maxDeliveryRadiusKm")]
    public double MaxDeliveryRadiusKm { get; set; }

    /// <summary>
    /// The pincodes Ojas delivers to. When this list is non-empty it is the authority on both
    /// questions that used to be answered from the customer's map pin — whether we deliver there
    /// at all, and what it costs — and the pin stops affecting money entirely, becoming purely
    /// navigation for the delivery partner.
    ///
    /// Empty means it has never been configured, in which case the older distance-from-pin rules
    /// below still apply. Those trust a coordinate the browser supplies, so a request claiming the
    /// warehouse's own position gets free delivery: configure this before going live.
    /// </summary>
    [BsonElement("serviceableAreas")]
    public List<ServiceableArea> ServiceableAreas { get; set; } = [];

    /// <summary>What delivery costs for a serviceable pincode that doesn't name its own charge.</summary>
    [BsonElement("defaultDeliveryCharge")]
    public decimal DefaultDeliveryCharge { get; set; }

    /// <summary>
    /// Flat-fee distance bands, nearest first. When there are any, they replace the per-km rule
    /// above: a customer is quoted one round figure for their band ("₹40, free above ₹349")
    /// instead of a per-km amount that was only known once they had pinned the map, and the
    /// furthest band's edge is the delivery radius.
    ///
    /// Introduced 2026-12-14 after a ₹15/km-from-zero rule was found to be charging ₹150 to
    /// deliver a ₹120 basket ten kilometres away, about twice what the trip costs.
    /// </summary>
    /// <remarks>Null in a save means "not sent", and keeps the bands already stored (see
    /// DeliveryChargesService.UpsertAsync): an admin page loaded before bands existed would
    /// otherwise wipe them the next time it saved the warehouse. An empty list removes them.</remarks>
    [BsonElement("zones")]
    public List<DeliveryZone>? Zones { get; set; }

    /// <summary>True once delivery is priced by distance band rather than per km.</summary>
    public bool ChargesByZone => Zones is { Count: > 0 };

    /// <summary>True once delivery is priced from the pincode list rather than from a map pin.</summary>
    public bool ChargesByPincode => ServiceableAreas.Count > 0;

    [BsonElement("isActive")]
    public bool IsActive { get; set; } = true;

    [BsonElement("createdAt")]
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    [BsonElement("updatedAt")]
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>Where the customer wants delivery, for a pre-order estimate. Sent in a POST body so the
/// pin never appears in a URL - see DeliveryChargesController.Calculate.</summary>
public record DeliveryQuoteRequest(
    [System.ComponentModel.DataAnnotations.Range(-90, 90)] double Latitude,
    [System.ComponentModel.DataAnnotations.Range(-180, 180)] double Longitude,
    [System.ComponentModel.DataAnnotations.MaxLength(10)] string? Pincode = null);

