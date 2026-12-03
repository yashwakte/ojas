namespace OjasApi.Services;

/// <summary>
/// Keeps the API awake through the hours customers shop by calling its own public /health
/// address every five minutes.
///
/// Why this exists: Render's free plan shuts an instance down after 15 minutes without an
/// inbound request, and starting it again takes 22-26 seconds (measured 2026-12-03). A
/// visitor who arrives to a sleeping API waits that long to sign in. Two outside schedulers were
/// tried first: GitHub Actions ran its "every 5 minutes" job only 1-3 times a day, and an
/// external site (cron-job.org) puts the shop's uptime in a third party's hands. This timer runs
/// inside the API, so it needs no other service at all.
///
/// Why the public address and not localhost: Render decides an instance is idle by the
/// requests that reach it through its own edge. A call to localhost never leaves the machine and
/// would not count; a call to https://ojas-api-kl2q.onrender.com goes out and comes back in, as a
/// customer's would.
///
/// What it cannot do: wake an instance that is already asleep - a sleeping process runs no
/// timers. Whatever request arrives first after the night (a customer, the daily 06:00 IST site
/// rebuild, the hourly GitHub wake-up in keep-api-warm.yml) starts it, and from then on this
/// keeps it up until midnight.
///
/// Why not around the clock: Render's free plan gives the whole workspace 750 instance-hours a
/// month. 06:00-24:00 IST plus the 15-minute wind-down is about 18 hours a day, ~565 a month;
/// 24 hours a day would be ~744 and leave nothing for any other free service in the workspace.
///
/// Off unless the address is known: Render sets RENDER_EXTERNAL_URL on every web service. Local
/// runs and the test suite have no such variable, so nothing is pinged there. KeepAwake:Url
/// overrides it if the API is ever served from another address.
/// </summary>
public sealed class KeepAwakeService : BackgroundService
{
    public static readonly TimeSpan Interval = TimeSpan.FromMinutes(5);

    /// <summary>India has no daylight saving, so a fixed offset is exact and needs no tz data.</summary>
    private static readonly TimeSpan IndiaOffset = TimeSpan.FromHours(5.5);

    /// <summary>Shop hours, India time: from 06:00 until midnight.</summary>
    private const int FirstHour = 6;

    private readonly HttpClient _http;
    private readonly ILogger<KeepAwakeService> _logger;
    private readonly TimeProvider _clock;
    private readonly Uri? _healthUrl;

    public KeepAwakeService(
        HttpClient http,
        IConfiguration configuration,
        ILogger<KeepAwakeService> logger,
        TimeProvider clock)
    {
        _http = http;
        _logger = logger;
        _clock = clock;
        _healthUrl = HealthUrlFrom(configuration);
        // A ping that hangs must not hold up the next one; a cold start answers well inside this.
        _http.Timeout = TimeSpan.FromSeconds(60);
    }

    /// <summary>Where the pings go, or null when this instance has no public address.</summary>
    public Uri? HealthUrl => _healthUrl;

    internal static Uri? HealthUrlFrom(IConfiguration configuration)
    {
        var baseUrl = configuration["KeepAwake:Url"];
        if (string.IsNullOrWhiteSpace(baseUrl)) baseUrl = configuration["RENDER_EXTERNAL_URL"];
        if (string.IsNullOrWhiteSpace(baseUrl)) return null;
        if (!Uri.TryCreate(baseUrl.Trim().TrimEnd('/') + "/health", UriKind.Absolute, out var url)) return null;
        return url.Scheme == Uri.UriSchemeHttps ? url : null;
    }

    /// <summary>True from 06:00 until midnight, India time.</summary>
    public static bool IsShopHours(DateTimeOffset now) => now.ToOffset(IndiaOffset).Hour >= FirstHour;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (_healthUrl is null)
        {
            _logger.LogInformation("Keep-awake is off: this instance has no public address (RENDER_EXTERNAL_URL).");
            return;
        }

        _logger.LogInformation(
            "Keep-awake is on: {Url} every {Minutes} minutes, 06:00-24:00 IST.", _healthUrl, Interval.TotalMinutes);

        using var timer = new PeriodicTimer(Interval, _clock);
        try
        {
            do
            {
                await PingOnceAsync(stoppingToken);
            }
            while (await timer.WaitForNextTickAsync(stoppingToken));
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
            // Shutting down.
        }
    }

    /// <summary>
    /// One tick: pings if it is shop hours. Returns whether a ping was sent. Never throws for a
    /// failed ping - the next tick tries again, and a real outage shows in the logs.
    /// </summary>
    internal async Task<bool> PingOnceAsync(CancellationToken cancellationToken)
    {
        if (_healthUrl is null || !IsShopHours(_clock.GetUtcNow())) return false;

        try
        {
            using var response = await _http.GetAsync(_healthUrl, cancellationToken);
            if (!response.IsSuccessStatusCode)
            {
                _logger.LogWarning("Keep-awake ping answered HTTP {Status}.", (int)response.StatusCode);
            }
        }
        catch (Exception ex) when ((ex is HttpRequestException or TaskCanceledException) && !cancellationToken.IsCancellationRequested)
        {
            _logger.LogWarning(ex, "Keep-awake ping failed.");
        }
        return true;
    }
}
