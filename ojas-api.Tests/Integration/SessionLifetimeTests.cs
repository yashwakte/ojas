using System.Net;
using MongoDB.Driver;
using OjasApi.Models;
using Shouldly;

namespace OjasApi.Tests.Integration;

/// <summary>
/// How long a sign-in lasts, and - more importantly - what stops it lasting forever.
///
/// Sessions used to renew themselves indefinitely: every refresh minted a successor with a full
/// fresh 30-day window, so anyone who kept using the app was never signed out, and a stolen token
/// that kept being used stayed alive for good. Two things changed. Staff sessions are short,
/// because an admin or delivery session reads other people's data and lives on a phone that gets
/// shared and lost. And every session now carries the timestamp of the sign-in it descends from,
/// which is the part a thief holding a live token cannot refresh past.
/// </summary>
[Collection(MongoCollectionFixture.Name)]
public class SessionLifetimeTests : IDisposable
{
    private readonly OjasApiFactory _factory;

    public SessionLifetimeTests(MongoRunnerFixture mongo)
    {
        _factory = new OjasApiFactory(mongo);
    }

    public void Dispose() => _factory.Dispose();

    private async Task<RefreshToken> NewestTokenAsync(string userId)
    {
        RefreshToken? token = null;
        await _factory.SeedAsync(async db =>
        {
            token = await db.RefreshTokens
                .Find(r => r.UserId == userId)
                .SortByDescending(r => r.CreatedAt)
                .FirstOrDefaultAsync();
        });
        token.ShouldNotBeNull();
        return token;
    }

    [Fact]
    public async Task CustomerSession_IdlesOutAfterThirtyDays()
    {
        using var client = _factory.CreateClient();
        var (auth, _) = await client.RegisterAsync();

        var token = await NewestTokenAsync(auth.Id);

        // Thirty days since 2026-12-14 (was one): a customer back next week is still signed in.
        (token.ExpiresAt - DateTime.UtcNow).TotalDays.ShouldBeInRange(29.9, 30);
        token.FamilyStartedAt.ShouldNotBeNull();
    }

    [Fact]
    public async Task StaffSession_IdlesOutAfterEightHours()
    {
        using var client = _factory.CreateClient();
        var (auth, _) = await _factory.SeedAndLoginAsStaffAsync(client, UserRoles.Admin);

        var token = await NewestTokenAsync(auth.Id);

        // Eight hours of inactivity, and it slides on every use - see the working-day test below.
        (token.ExpiresAt - DateTime.UtcNow).TotalHours.ShouldBeInRange(7.5, 8);
    }

    [Fact]
    public async Task AnAdminStillWorkingLateIsNotThrownOutOnTheWallClock()
    {
        using var client = _factory.CreateClient();
        var (auth, _) = await _factory.SeedAndLoginAsStaffAsync(client, UserRoles.Admin);
        var signIn = await NewestTokenAsync(auth.Id);

        // Signed in at noon; it is now 7:50pm and they are picking the work back up. Under the
        // previous model - eight hours measured from sign-in, no matter what - they were thrown
        // out at 8pm mid-task. The idle window has to slide instead.
        var noon = DateTime.UtcNow.AddHours(-7.8);
        await _factory.SeedAsync(async db =>
        {
            await db.RefreshTokens.UpdateOneAsync(
                r => r.TokenHash == signIn.TokenHash,
                Builders<RefreshToken>.Update.Set(r => r.FamilyStartedAt, noon));
        });

        var refreshed = await client.PostAsync("/api/auth/refresh", null);
        refreshed.StatusCode.ShouldBe(HttpStatusCode.OK);

        var successor = await NewestTokenAsync(auth.Id);
        // A fresh eight hours of headroom from now, not the twelve minutes left on the old clock.
        (successor.ExpiresAt - DateTime.UtcNow).TotalHours.ShouldBeGreaterThan(7);
        // But the sign-in it descends from is unchanged, so the day-long ceiling still applies.
        successor.FamilyStartedAt!.Value.ShouldBe(noon, TimeSpan.FromSeconds(2));
    }

    [Fact]
    public async Task AStaffSessionStillEndsAfterADayHoweverMuchItIsUsed()
    {
        using var client = _factory.CreateClient();
        var (auth, _) = await _factory.SeedAndLoginAsStaffAsync(client, UserRoles.Admin);
        var signIn = await NewestTokenAsync(auth.Id);

        await _factory.SeedAsync(async db =>
        {
            await db.RefreshTokens.UpdateOneAsync(
                r => r.TokenHash == signIn.TokenHash,
                Builders<RefreshToken>.Update
                    .Set(r => r.FamilyStartedAt, DateTime.UtcNow.AddHours(-25))
                    .Set(r => r.ExpiresAt, DateTime.UtcNow.AddHours(5)));
        });

        // Constantly refreshed for a day and a night, the sliding window would happily continue.
        // The ceiling is what stops it.
        (await client.PostAsync("/api/auth/refresh", null)).StatusCode.ShouldBe(HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task Refreshing_DoesNotExtendTheSessionPastItsCeiling()
    {
        using var client = _factory.CreateClient();
        var (auth, _) = await client.RegisterAsync();

        var original = await NewestTokenAsync(auth.Id);

        // Pretend this sign-in happened eighty-nine and a half days ago. The idle window would
        // happily hand out another thirty; the ninety-day ceiling is what must win.
        var signedInAt = DateTime.UtcNow.AddDays(-89.5);
        await _factory.SeedAsync(async db =>
        {
            await db.RefreshTokens.UpdateOneAsync(
                r => r.TokenHash == original.TokenHash,
                Builders<RefreshToken>.Update.Set(r => r.FamilyStartedAt, signedInAt));
        });

        var refreshed = await client.PostAsync("/api/auth/refresh", null);
        refreshed.StatusCode.ShouldBe(HttpStatusCode.OK);

        var successor = await NewestTokenAsync(auth.Id);
        successor.FamilyStartedAt!.Value.ShouldBe(signedInAt, TimeSpan.FromSeconds(2));
        // Half a day of headroom left out of ninety, not a fresh thirty days.
        (successor.ExpiresAt - DateTime.UtcNow).TotalHours.ShouldBeLessThan(13);
    }

    [Fact]
    public async Task ASessionPastItsCeiling_IsRefusedAndItsWholeFamilyRevoked()
    {
        using var client = _factory.CreateClient();
        var (auth, _) = await client.RegisterAsync();
        var original = await NewestTokenAsync(auth.Id);

        // Past the ceiling, but the token's own stored expiry left deliberately in the future -
        // so this proves the ceiling is enforced in its own right, not merely implied by expiry.
        await _factory.SeedAsync(async db =>
        {
            await db.RefreshTokens.UpdateOneAsync(
                r => r.TokenHash == original.TokenHash,
                Builders<RefreshToken>.Update
                    .Set(r => r.FamilyStartedAt, DateTime.UtcNow.AddDays(-91))
                    .Set(r => r.ExpiresAt, DateTime.UtcNow.AddDays(10)));
        });

        var refreshed = await client.PostAsync("/api/auth/refresh", null);
        refreshed.StatusCode.ShouldBe(HttpStatusCode.Unauthorized);

        long surviving = 0;
        await _factory.SeedAsync(async db =>
        {
            surviving = await db.RefreshTokens.CountDocumentsAsync(r => r.UserId == auth.Id);
        });
        surviving.ShouldBe(0);
    }

    [Fact]
    public async Task PromotingSomeoneToStaff_EndsTheCustomerSessionTheyAlreadyHad()
    {
        using var client = _factory.CreateClient();
        var (auth, _) = await client.RegisterAsync();

        // Signed in as an ordinary customer, so this session began with a 30-day window.
        var asCustomer = await NewestTokenAsync(auth.Id);
        (asCustomer.ExpiresAt - DateTime.UtcNow).TotalHours.ShouldBeGreaterThan(23);

        await _factory.SeedAsync(async db =>
        {
            await db.Users.UpdateOneAsync(
                u => u.Id == auth.Id,
                Builders<User>.Update.Set(u => u.Role, UserRoles.Admin));
        });

        // Stronger than merely re-pricing the session against the new role: a staff session has
        // to be pinned to an enrolled device, and a customer's never was, so the old session
        // cannot continue at all. The promoted account signs in again and enrols a device, which
        // is exactly what should happen - a month-long, device-less admin session is the hole
        // that would otherwise open on every promotion.
        var refreshed = await client.PostAsync("/api/auth/refresh", null);
        refreshed.StatusCode.ShouldBe(HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task ASessionWrittenBeforeCeilingsExisted_IsNotSignedOutImmediately()
    {
        using var client = _factory.CreateClient();
        var (auth, _) = await client.RegisterAsync();
        var original = await NewestTokenAsync(auth.Id);

        // Rows predating the field have no sign-in timestamp to inherit. Those start their clock
        // at the next rotation rather than being treated as infinitely old, so shipping this does
        // not sign out everyone who is currently logged in.
        await _factory.SeedAsync(async db =>
        {
            await db.RefreshTokens.UpdateOneAsync(
                r => r.TokenHash == original.TokenHash,
                Builders<RefreshToken>.Update.Set(r => r.FamilyStartedAt, (DateTime?)null));
        });

        var refreshed = await client.PostAsync("/api/auth/refresh", null);
        refreshed.StatusCode.ShouldBe(HttpStatusCode.OK);

        var successor = await NewestTokenAsync(auth.Id);
        successor.FamilyStartedAt.ShouldNotBeNull();
        (successor.ExpiresAt - DateTime.UtcNow).TotalDays.ShouldBeInRange(29.9, 30);
    }
}
