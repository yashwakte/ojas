using System.Net;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using OjasApi.Services;
using Shouldly;

namespace OjasApi.Tests.Services;

/// <summary>
/// KeepAwakeService pings the API's own public /health so Render's free plan does not put it to
/// sleep while customers shop. These pin the three things that decide whether it does that:
/// the hours (India time, no DST), the address, and that a failed ping never takes the API down.
/// </summary>
public class KeepAwakeServiceTests
{
    private const string RenderUrl = "https://ojas-api-kl2q.onrender.com";

    private sealed class FixedClock(DateTimeOffset now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => now.ToUniversalTime();
    }

    private sealed class RecordingHandler(Func<HttpRequestMessage, HttpResponseMessage> respond) : HttpMessageHandler
    {
        public List<Uri> Requests { get; } = [];

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Requests.Add(request.RequestUri!);
            return Task.FromResult(respond(request));
        }
    }

    private static IConfiguration Config(params (string Key, string Value)[] values) =>
        new ConfigurationBuilder()
            .AddInMemoryCollection(values.ToDictionary(v => v.Key, v => (string?)v.Value))
            .Build();

    private static DateTimeOffset India(int hour, int minute) =>
        new(2026, 12, 4, hour, minute, 0, TimeSpan.FromHours(5.5));

    private static (KeepAwakeService Service, RecordingHandler Handler) Make(
        DateTimeOffset now,
        IConfiguration? config = null,
        Func<HttpRequestMessage, HttpResponseMessage>? respond = null)
    {
        var handler = new RecordingHandler(respond ?? (_ => new HttpResponseMessage(HttpStatusCode.OK)));
        var service = new KeepAwakeService(
            new HttpClient(handler),
            config ?? Config(("RENDER_EXTERNAL_URL", RenderUrl)),
            NullLogger<KeepAwakeService>.Instance,
            new FixedClock(now));
        return (service, handler);
    }

    // ---------- Hours ----------

    [Theory]
    [InlineData(6, 0, true)]    // opening: the first customer of the morning
    [InlineData(13, 0, true)]
    [InlineData(23, 59, true)]  // last ping of the day; the instance sleeps ~15 minutes later
    [InlineData(0, 0, false)]   // midnight: let it sleep, to stay inside 750 free hours a month
    [InlineData(3, 30, false)]
    [InlineData(5, 59, false)]
    public void IsShopHours_FollowsIndiaTime(int hour, int minute, bool expected)
    {
        KeepAwakeService.IsShopHours(India(hour, minute)).ShouldBe(expected);
    }

    [Fact]
    public void IsShopHours_ReadsTheInstantNotTheServersClock()
    {
        // Render's servers run on UTC. 00:30 UTC is 06:00 in India - shop hours;
        // 18:30 UTC is midnight in India - not.
        KeepAwakeService.IsShopHours(new DateTimeOffset(2026, 12, 4, 0, 30, 0, TimeSpan.Zero)).ShouldBeTrue();
        KeepAwakeService.IsShopHours(new DateTimeOffset(2026, 12, 4, 18, 30, 0, TimeSpan.Zero)).ShouldBeFalse();
    }

    // ---------- Address ----------

    [Fact]
    public void HealthUrl_ComesFromRendersOwnVariable()
    {
        KeepAwakeService.HealthUrlFrom(Config(("RENDER_EXTERNAL_URL", RenderUrl + "/")))!
            .ToString().ShouldBe(RenderUrl + "/health");
    }

    [Fact]
    public void HealthUrl_ConfigOverridesRender()
    {
        KeepAwakeService.HealthUrlFrom(Config(
                ("RENDER_EXTERNAL_URL", RenderUrl),
                ("KeepAwake:Url", "https://api.ojasaata.com")))!
            .ToString().ShouldBe("https://api.ojasaata.com/health");
    }

    [Theory]
    [InlineData(null)]                       // a local run or the test suite: no public address
    [InlineData("")]
    [InlineData("not a url")]
    [InlineData("http://ojas-api-kl2q.onrender.com")] // only ever https
    public void HealthUrl_IsNull_WithoutAUsablePublicAddress(string? value)
    {
        var config = value is null ? Config() : Config(("RENDER_EXTERNAL_URL", value));
        KeepAwakeService.HealthUrlFrom(config).ShouldBeNull();
    }

    // ---------- Pinging ----------

    [Fact]
    public async Task PingOnce_CallsThePublicHealthCheck_InShopHours()
    {
        var (service, handler) = Make(India(21, 43));

        (await service.PingOnceAsync(CancellationToken.None)).ShouldBeTrue();

        handler.Requests.ShouldHaveSingleItem().ToString().ShouldBe(RenderUrl + "/health");
    }

    [Fact]
    public async Task PingOnce_StaysQuiet_Overnight()
    {
        var (service, handler) = Make(India(2, 0));

        (await service.PingOnceAsync(CancellationToken.None)).ShouldBeFalse();

        handler.Requests.ShouldBeEmpty();
    }

    [Fact]
    public async Task PingOnce_DoesNothing_WithoutAPublicAddress()
    {
        var (service, handler) = Make(India(12, 0), Config());

        (await service.PingOnceAsync(CancellationToken.None)).ShouldBeFalse();

        handler.Requests.ShouldBeEmpty();
    }

    [Fact]
    public async Task PingOnce_SurvivesAFailedOrUnhealthyAnswer()
    {
        // A network error or a 503 is logged and the next tick tries again - it must never
        // escape and stop the hosted service (or the host).
        var (failing, _) = Make(India(12, 0), respond: _ => throw new HttpRequestException("connection refused"));
        (await failing.PingOnceAsync(CancellationToken.None)).ShouldBeTrue();

        var (unhealthy, _) = Make(India(12, 0), respond: _ => new HttpResponseMessage(HttpStatusCode.ServiceUnavailable));
        (await unhealthy.PingOnceAsync(CancellationToken.None)).ShouldBeTrue();
    }
}
