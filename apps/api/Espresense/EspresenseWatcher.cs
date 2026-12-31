using System.Collections.Concurrent;
using System.Text.Json;
using HomeyDash.Api.Realtime;
using Microsoft.AspNetCore.SignalR;

namespace HomeyDash.Api.Espresense;

/// <summary>
/// Looks at every ESPresense account's Companion each few seconds (ADR-0018) and pushes the houses as <c>Espresense</c> when
/// something moved. Remembers where a device was last, which Companion forgets as soon as nothing hears it. Displays never
/// call Companion.
/// </summary>
public sealed class EspresenseWatcher(EspresenseAccounts accounts, IEspresense source, IHubContext<RealtimeHub> hub, TimeProvider time,
    ILogger<EspresenseWatcher> logger) : BackgroundService
{
    private static readonly TimeSpan Every = TimeSpan.FromSeconds(3);
    private static readonly TimeSpan RetryEvery = TimeSpan.FromSeconds(15);

    private sealed class Watch(EspresenseAccount account)
    {
        public readonly EspresenseAccount Account = account;
        public readonly Dictionary<string, TrackedDevice> LastPlaces = [];
        public DateTimeOffset NextAt = DateTimeOffset.MinValue;
        public volatile EspresenseHouse House = Loading(account);
        public volatile MapOrigin? Origin;
    }

    private readonly ConcurrentDictionary<int, Watch> _watches = new();
    private readonly SemaphoreSlim _wake = new(0);

    // Every account's house, oldest account first.
    public IReadOnlyList<EspresenseHouse> All =>
        accounts.All.Select(a => _watches.TryGetValue(a.Id, out var w) && w.Account == a ? w.House : Loading(a)).ToList();

    // Where the plan of an account is on its map; null until its Companion answered.
    public MapOrigin? OriginOf(int accountId) => _watches.TryGetValue(accountId, out var watch) ? watch.Origin : null;

    private static EspresenseHouse Loading(EspresenseAccount account) => new(account.Id, account.Name, "loading", null, [], []);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        void Changed() => _wake.Release();
        accounts.Changed += Changed;
        try
        {
            while (!stoppingToken.IsCancellationRequested)
            {
                // Whatever goes wrong in one look, the watcher keeps looking: a dead background service stops the API.
                try
                {
                    await LookAsync(stoppingToken);
                }
                catch (Exception e) when (e is not OperationCanceledException || !stoppingToken.IsCancellationRequested)
                {
                    logger.LogError(e, "Could not look at ESPresense");
                }
                // Without an account there is nothing to look at until one is set up.
                await _wake.WaitAsync(accounts.All.Count == 0 ? Timeout.InfiniteTimeSpan : Every, stoppingToken);
            }
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
        }
        finally
        {
            accounts.Changed -= Changed;
        }
    }

    private async Task LookAsync(CancellationToken ct)
    {
        var all = accounts.All;
        var changed = false;
        // A removed or changed account starts over.
        foreach (var (id, watch) in _watches)
            if (!all.Contains(watch.Account)) changed |= _watches.TryRemove(id, out _);

        var looks = all.Select(async account =>
        {
            var isNew = !_watches.ContainsKey(account.Id);
            var watch = _watches.GetOrAdd(account.Id, _ => new Watch(account));
            if (time.GetUtcNow() < watch.NextAt) return false;
            var before = JsonSerializer.Serialize(watch.House);
            watch.House = await RefreshAsync(watch, ct);
            return isNew || before != JsonSerializer.Serialize(watch.House);
        });
        changed |= (await Task.WhenAll(looks)).Any(c => c);
        if (!changed) return;
        try
        {
            await hub.Clients.All.SendAsync("Espresense", All, ct);
        }
        catch (Exception e) when (e is not OperationCanceledException)
        {
            logger.LogWarning(e, "Could not push ESPresense");
        }
    }

    private async Task<EspresenseHouse> RefreshAsync(Watch watch, CancellationToken ct)
    {
        try
        {
            var sight = await source.SightAsync(watch.Account.Address, ct);
            watch.NextAt = DateTimeOffset.MinValue;
            watch.Origin = sight.Origin;
            return new EspresenseHouse(watch.Account.Id, watch.Account.Name, "connected", null, sight.Floors,
                sight.Devices.Select(d => Remember(watch.LastPlaces, d)).ToList());
        }
        // Anything else, such as a bug, fails this account only.
        catch (Exception e) when (e is not OperationCanceledException || !ct.IsCancellationRequested)
        {
            var error = (e as EspresenseException)?.Message ?? "Cannot reach ESPresense Companion.";
            // Said once, not at every look while it stays away.
            if (watch.House.Error != error) logger.LogWarning(e, "No devices from ESPresense {Account}: {Error}", watch.Account.Name, error);
            watch.NextAt = time.GetUtcNow() + RetryEvery;
            return watch.House with { Status = "disconnected", Error = error };
        }
    }

    // A device out of sight keeps the place it was seen at last.
    public static TrackedDevice Remember(Dictionary<string, TrackedDevice> places, TrackedDevice device)
    {
        if (device.Present)
        {
            places[device.Id] = device;
            return device;
        }
        return places.TryGetValue(device.Id, out var last)
            ? device with { FloorId = last.FloorId, RoomId = last.RoomId, At = last.At, Approximate = last.Approximate }
            : device;
    }
}
