using System.Collections.Concurrent;
using HomeyDash.Api.Data;
using HomeyDash.Api.Plex;
using HomeyDash.Api.Realtime;
using Microsoft.AspNetCore.SignalR;

namespace HomeyDash.Api.Jellyfin;

/// <summary>
/// Watches the server of every Jellyfin account (ADR-0017) as PlexWatcher watches Plex: what plays every few seconds, and the
/// libraries' newest items every 10 minutes. Every account's overview is pushed as <c>Jellyfin</c>, in Plex's shape, and what
/// plays as <c>JellyfinSessions</c>, only when more than the steady progress of playing changed.
/// </summary>
public sealed class JellyfinWatcher(
    IJellyfin jellyfin, JellyfinAccounts accounts, IHubContext<RealtimeHub> hub, IServiceScopeFactory scopes, TimeProvider time,
    ILogger<JellyfinWatcher> logger) : BackgroundService
{
    public const int RecentCount = 24;

    private static readonly TimeSpan SessionsEvery = TimeSpan.FromSeconds(3);
    private static readonly TimeSpan LibrariesEvery = TimeSpan.FromMinutes(10);
    private static readonly TimeSpan RetryEvery = TimeSpan.FromSeconds(15);
    private const long DriftMs = 5_000;

    private sealed class Watch(JellyfinAccount account)
    {
        public readonly JellyfinAccount Account = account;
        public readonly CancellationTokenSource Stop = new();
        public readonly SemaphoreSlim Wake = new(0);
        public readonly ConcurrentDictionary<string, PlexPlayer> Players = new();
        public volatile PlexOverview Overview = Initial(account);
        public volatile IReadOnlyList<PlexSession> Sessions = [];
    }

    private readonly ConcurrentDictionary<int, Watch> _watches = new();
    private readonly SemaphoreSlim _accountsChanged = new(0);

    public IReadOnlyList<PlexOverview> Overviews =>
        accounts.All.Select(a => _watches.TryGetValue(a.Id, out var w) ? w.Overview : Initial(a)).ToList();

    // A tile's account (settings.account), or the oldest when it names none; null while there is no Jellyfin account.
    public PlexOverview? Overview(int? accountId) =>
        accounts.For(accountId) is { } account ? _watches.TryGetValue(account.Id, out var w) ? w.Overview : Initial(account) : null;

    public IReadOnlyList<PlexSession> Sessions =>
        accounts.All.SelectMany(a => _watches.TryGetValue(a.Id, out var w) ? w.Sessions : []).ToList();

    public PlexSnapshot Snapshot => new(Overviews, Sessions);

    public void Wake(int accountId)
    {
        if (_watches.TryGetValue(accountId, out var watch)) watch.Wake.Release();
    }

    private static PlexOverview Initial(JellyfinAccount account) => new(account.Id, account.Name, "connected", null, false, [], []);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        accounts.Changed += OnAccountsChanged;
        try
        {
            while (!stoppingToken.IsCancellationRequested)
            {
                await ReconcileAsync(stoppingToken);
                await _accountsChanged.WaitAsync(stoppingToken);
            }
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
        }
        finally
        {
            accounts.Changed -= OnAccountsChanged;
            foreach (var watch in _watches.Values) watch.Stop.Cancel();
        }
    }

    private void OnAccountsChanged() => _accountsChanged.Release();

    // Watches new and changed accounts from the start, and stops watching removed ones.
    private async Task ReconcileAsync(CancellationToken stoppingToken)
    {
        var all = accounts.All;
        var changed = false;
        foreach (var (id, watch) in _watches)
        {
            if (all.Any(a => a.Id == id && a == watch.Account)) continue;
            watch.Stop.Cancel();
            _watches.TryRemove(id, out _);
            changed = true;
        }
        foreach (var account in all.Where(a => !_watches.ContainsKey(a.Id)))
        {
            var started = new Watch(account);
            _watches[account.Id] = started;
            _ = WatchAsync(started, stoppingToken);
            changed = true;
        }
        if (!changed) return;
        await SendAsync("Jellyfin", Overviews);
        await SendAsync("JellyfinSessions", Sessions);
        await PushDashboardsAsync();
    }

    private async Task WatchAsync(Watch watch, CancellationToken stoppingToken)
    {
        using var stop = CancellationTokenSource.CreateLinkedTokenSource(stoppingToken, watch.Stop.Token);
        var ct = stop.Token;
        var account = watch.Account;
        var server = account.Connection;
        var librariesAt = DateTimeOffset.MinValue;
        while (!ct.IsCancellationRequested)
        {
            var wait = SessionsEvery;
            try
            {
                var sessions = (await jellyfin.SessionsAsync(server, ct)).Select(s => s with { AccountId = account.Id }).ToList();
                foreach (var session in sessions) watch.Players[session.PlayerId] = new PlexPlayer(session.PlayerId, session.PlayerName);
                var libraries = watch.Overview.Libraries;
                if (time.GetUtcNow() - librariesAt >= LibrariesEvery || watch.Overview.Status != "connected" || !watch.Overview.Loaded)
                {
                    libraries = await jellyfin.LibrariesAsync(server, RecentCount, ct);
                    librariesAt = time.GetUtcNow();
                }
                var players = watch.Players.Values.OrderBy(p => p.Name, StringComparer.CurrentCultureIgnoreCase).ToList();
                await SetOverviewAsync(watch, new(account.Id, account.Name, "connected", null, true, libraries, players));
                await SetSessionsAsync(watch, sessions);
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                return;
            }
            catch (Exception e)
            {
                if (e is not JellyfinException) logger.LogWarning(e, "Watching Jellyfin account {Account} failed", account.Name);
                await SetOverviewAsync(watch, watch.Overview with
                {
                    Status = "disconnected",
                    Error = e is JellyfinException ? e.Message : "Could not reach Jellyfin.",
                });
                await SetSessionsAsync(watch, []);
                wait = RetryEvery;
            }

            try
            {
                await watch.Wake.WaitAsync(wait, ct);
            }
            catch (OperationCanceledException)
            {
                return;
            }
        }
    }

    private async Task SetOverviewAsync(Watch watch, PlexOverview overview)
    {
        var before = watch.Overview;
        if (before.AccountName == overview.AccountName && before.Status == overview.Status && before.Error == overview.Error
            && before.Loaded == overview.Loaded && before.Libraries.SequenceEqual(overview.Libraries, LibraryComparer.Instance)
            && before.Players.SequenceEqual(overview.Players))
            return;
        watch.Overview = overview;
        await SendAsync("Jellyfin", Overviews);
        if (!before.Libraries.Select(l => l.Id).SequenceEqual(overview.Libraries.Select(l => l.Id)) || before.Loaded != overview.Loaded)
            await PushDashboardsAsync();
    }

    private async Task SetSessionsAsync(Watch watch, IReadOnlyList<PlexSession> sessions)
    {
        var before = watch.Sessions;
        watch.Sessions = sessions;
        if (!Differs(before, sessions)) return;
        await SendAsync("JellyfinSessions", Sessions);
    }

    private static bool Differs(IReadOnlyList<PlexSession> before, IReadOnlyList<PlexSession> after) =>
        before.Count != after.Count || before.Zip(after).Any(pair =>
        {
            var (a, b) = pair;
            if (a with { OffsetMs = 0, At = default } != b with { OffsetMs = 0, At = default }) return true;
            var expected = a.OffsetMs + (a.State == "playing" ? (long)(b.At - a.At).TotalMilliseconds : 0);
            return Math.Abs(expected - b.OffsetMs) > DriftMs;
        });

    private async Task SendAsync(string message, object payload)
    {
        try
        {
            await hub.Clients.All.SendAsync(message, payload);
        }
        catch (Exception e)
        {
            logger.LogWarning(e, "Could not push {Message}", message);
        }
    }

    private async Task PushDashboardsAsync()
    {
        try
        {
            using var scope = scopes.CreateScope();
            await scope.ServiceProvider.GetRequiredService<RealtimeNotifier>()
                .DashboardsChangedAsync(scope.ServiceProvider.GetRequiredService<HomeyDashDbContext>(), CancellationToken.None);
        }
        catch (Exception e)
        {
            logger.LogWarning(e, "Could not push the dashboards");
        }
    }

    private sealed class LibraryComparer : IEqualityComparer<PlexLibrary>
    {
        public static readonly LibraryComparer Instance = new();

        public bool Equals(PlexLibrary? a, PlexLibrary? b) =>
            a is not null && b is not null && a.Id == b.Id && a.Title == b.Title && a.Type == b.Type && a.Count == b.Count
            && a.Recent.SequenceEqual(b.Recent) && a.Titles.SequenceEqual(b.Titles);

        public int GetHashCode(PlexLibrary library) => library.Id.GetHashCode();
    }
}
