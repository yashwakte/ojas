using Microsoft.Extensions.DependencyInjection;
using MongoDB.Driver;
using OjasApi.Models;
using OjasApi.Services;
using Shouldly;

namespace OjasApi.Tests.Integration;

/// <summary>
/// The September 2026 category change, run against a real MongoDB. Live products were filed under
/// Flour, Grains, Health Mix, Premium Atta and Powder Box; the boot migration moves each into its
/// new aisle, and must never undo a category the owner has since chosen themselves.
/// </summary>
[Collection(MongoCollectionFixture.Name)]
public class CatalogueCategoryTests : IDisposable
{
    private readonly OjasApiFactory _factory;

    public CatalogueCategoryTests(MongoRunnerFixture mongo)
    {
        _factory = new OjasApiFactory(mongo);
    }

    public void Dispose() => _factory.Dispose();

    private static Product Make(string name, string category) => new()
    {
        Name = name,
        Description = "Seeded for tests",
        Price = 50m,
        Category = category,
        Weight = "500g",
    };

    /// <summary>
    /// Program.cs seeds the catalogue on a background task at startup: it fills an EMPTY collection,
    /// then re-files products by name. Clearing the collection before that has finished lets it put
    /// the catalogue back on top of these products, or move them (seen on CI, 2026-12-16, after the
    /// old wait only covered the first insert) - so wait for the whole of it.
    /// </summary>
    private Task WaitForStartupSeedAsync() =>
        _factory.Services.GetRequiredService<ProductSeedStatus>().Completion.WaitAsync(TimeSpan.FromSeconds(60));

    /// <summary>Replaces the catalogue with these products, runs the boot migration, returns the
    /// result keyed by name.</summary>
    private async Task<Dictionary<string, string>> MigrateAsync(params Product[] products)
    {
        var categories = new Dictionary<string, string>();
        await _factory.SeedAsync(async db =>
        {
            await WaitForStartupSeedAsync();
            await db.Products.DeleteManyAsync(_ => true);
            await db.Products.InsertManyAsync(products);

            await new ProductService(db).MigrateLegacyProductsAsync();

            var after = await db.Products.Find(_ => true).ToListAsync();
            foreach (var p in after) categories[p.Name] = p.Category;
        });
        return categories;
    }

    [Fact]
    public async Task MovesEachLiveProductIntoItsNewAisle()
    {
        var result = await MigrateAsync(
            Make("Sorghum Flour", "Flour"),
            Make("Modak Pith", "Flour"),
            Make("Anarasa Flour", "Flour"),
            Make("Wheat Daliya", "Grains"),
            Make("Chana Sattu", "Health Mix"),
            Make("Custard Powder - Mango Flavour", "Powder Box"),
            Make("Corn Flour", "Powder Box"),
            Make("Cinnamon Powder", "Powder Box"),
            Make("Rock Salt", "Powder Box"));

        result["Sorghum Flour"].ShouldBe("Everyday Flours");
        // Flour was too broad to translate on its own: the festive flours go to their own aisle.
        result["Modak Pith"].ShouldBe("Traditional & Festive");
        result["Anarasa Flour"].ShouldBe("Traditional & Festive");
        result["Wheat Daliya"].ShouldBe("Health & Nutrition");
        result["Chana Sattu"].ShouldBe("Health & Nutrition");
        result["Custard Powder - Mango Flavour"].ShouldBe("Baking & Desserts");
        result["Corn Flour"].ShouldBe("Baking & Desserts");
        // ...and so was Powder Box: spices are not baking goods.
        result["Cinnamon Powder"].ShouldBe("Spices & Essentials");
        result["Rock Salt"].ShouldBe("Upwas");
    }

    [Fact]
    public async Task AProductItDoesNotKnowByName_FollowsItsOldCategory()
    {
        // One the owner added through the admin console, under a category that has since gone.
        var result = await MigrateAsync(
            Make("Khapli Wheat Atta", "Premium Atta"),
            Make("Rose Syrup", "Powder Box"),
            Make("Multigrain Mix", "Health Mix"));

        result["Khapli Wheat Atta"].ShouldBe("Everyday Flours");
        result["Rose Syrup"].ShouldBe("Baking & Desserts");
        result["Multigrain Mix"].ShouldBe("Health & Nutrition");
    }

    /// <summary>"Health & Breakfast" was renamed, not broken up: everything in it moves to "Health &
    /// Nutrition" as it is, including anything the by-name table would otherwise send elsewhere -
    /// an item the owner filed in that aisle stays in that aisle.</summary>
    [Fact]
    public async Task TheRenamedAisle_MovesEverythingInItAcross()
    {
        var result = await MigrateAsync(
            Make("Chana Sattu", "Health & Breakfast"),
            Make("Multigrain Mix", "Health & Breakfast"),
            Make("Modak Pith", "Health & Breakfast"));

        result["Chana Sattu"].ShouldBe("Health & Nutrition");
        result["Multigrain Mix"].ShouldBe("Health & Nutrition");
        result["Modak Pith"].ShouldBe("Health & Nutrition");
    }

    [Fact]
    public async Task NeverMovesAProductTheOwnerHasAlreadyFiled()
    {
        // The owner has deliberately put Modak Pith in Upwas. Running on every boot is only safe
        // because a category that is not a retired one is left exactly where it is.
        var result = await MigrateAsync(
            Make("Modak Pith", "Upwas"),
            Make("Corn Flour", "Spices & Essentials"));

        result["Modak Pith"].ShouldBe("Upwas");
        result["Corn Flour"].ShouldBe("Spices & Essentials");
    }

    [Fact]
    public async Task RunningItAgainChangesNothing()
    {
        await MigrateAsync(Make("Bajra Flour", "Flour"), Make("Baking Soda", "Powder Box"));

        var second = new Dictionary<string, string>();
        await _factory.SeedAsync(async db =>
        {
            await new ProductService(db).MigrateLegacyProductsAsync();
            foreach (var p in await db.Products.Find(_ => true).ToListAsync()) second[p.Name] = p.Category;
        });

        second["Bajra Flour"].ShouldBe("Everyday Flours");
        second["Baking Soda"].ShouldBe("Baking & Desserts");
    }
}
