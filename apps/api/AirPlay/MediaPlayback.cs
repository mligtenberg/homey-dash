using HomeyDash.AirPlay;
using HomeyDash.Api.Jellyfin;
using HomeyDash.Api.Plex;
using Microsoft.AspNetCore.SignalR;

namespace HomeyDash.Api.AirPlay;

/// <summary>
/// Plays what a media account holds on an AirPlay receiver (ADR-0012): a movie, an episode, a track, or an album, which is
/// its tracks one after the other, as is a season of episodes. The receiver plays one stream at a time, so the rest of an album or season waits in
/// <see cref="AirPlayNow"/> and the next track or episode starts when the receiver finishes the one before. Failures are
/// <see cref="HubException"/>s, whose message is what a screen shows. <see cref="PlexPlayback"/> and <see cref="JellyfinPlayback"/>
/// say where the items and their streams come from.
/// </summary>
public abstract class MediaPlayback : IDisposable
{
    private readonly AirPlayOptions _options;
    private readonly IAirPlay _airPlay;
    private readonly AirPlayNow _nowPlaying;
    private readonly ILogger _log;
    private readonly string _source;
    private readonly string _server;

    /// <param name="source">What <see cref="AirPlayPlayback.Source"/> says of what plays from here.</param>
    /// <param name="server">The server's name in messages.</param>
    protected MediaPlayback(string source, string server, AirPlayOptions options, IAirPlay airPlay, AirPlayNow nowPlaying, ILogger log)
    {
        _source = source;
        _server = server;
        _options = options;
        _airPlay = airPlay;
        _nowPlaying = nowPlaying;
        _log = log;
        _nowPlaying.Advance[source] = AdvanceAsync;
    }

    // Each of these fails with a HubException when the account is gone.
    protected abstract Task<PlexItem?> ItemAsync(int accountId, string itemId, CancellationToken ct);

    protected abstract Task<IReadOnlyList<PlexItem>> ChildrenAsync(int accountId, string itemId, CancellationToken ct);

    /// <summary>The address the receiver fetches the item's stream from, known to answer.</summary>
    protected abstract Task<string> StreamAsync(int accountId, PlexItem item, PlexStreamChoice? choice, CancellationToken ct);

    /// <summary>
    /// Plays an item. An album plays from its first track, or from <paramref name="startTrackId"/> when it names one; either way
    /// the tracks after it follow.
    /// </summary>
    public async Task PlayAsync(int accountId, string itemId, string deviceId, string? startTrackId, PlexStreamChoice? choice, CancellationToken ct)
    {
        if (!_options.Enabled) throw new HubException("AirPlay isn't set up.");
        try
        {
            var item = await ItemAsync(accountId, itemId, ct) ?? throw new HubException($"{_server} no longer has that.");
            switch (item.Kind)
            {
                case "movie" or "episode" or "track":
                    await StartAsync(accountId, item, deviceId, choice, item.Kind == "track" ? item.Subtitle : null, ct);
                    // Starting this over with another track (choice) goes on with the album it is part of.
                    if (choice is null) _nowPlaying.SetQueue(deviceId, null);
                    break;
                case "album" or "season":
                    // A season is a queue like an album: its episodes one after the other.
                    var childKind = item.Kind == "album" ? "track" : "episode";
                    var tracks = (await ChildrenAsync(accountId, item.Id, ct)).Where(t => t.Kind == childKind).ToList();
                    if (tracks.Count == 0) throw new HubException(item.Kind == "album" ? "That album has no tracks." : "That season has no episodes.");
                    var first = startTrackId is null ? 0 : tracks.FindIndex(t => t.Id == startTrackId);
                    if (first < 0) throw new HubException(item.Kind == "album" ? "That track isn't on the album." : "That episode isn't in the season.");
                    var queue = new AirPlayQueue(item, tracks, first);
                    await StartAsync(accountId, tracks[first], deviceId, null, queue.Detail, ct);
                    _nowPlaying.SetQueue(deviceId, queue);
                    break;
                default:
                    throw new HubException("Only a movie, an episode, a season, an album or a track plays on AirPlay.");
            }
        }
        catch (Exception e) when (e is PlexException or JellyfinException or AirPlayException)
        {
            throw new HubException(e.Message);
        }
    }

    private async Task StartAsync(int accountId, PlexItem item, string deviceId, PlexStreamChoice? choice, string? detail, CancellationToken ct)
    {
        await _airPlay.PlayAsync(deviceId, await StreamAsync(accountId, item, choice, ct), ct);
        var name = (await _airPlay.PairedAsync(ct)).FirstOrDefault(d => d.Id == deviceId)?.Name ?? deviceId;
        await _nowPlaying.StartedAsync(new AirPlayPlayback(deviceId, name, accountId, item.Id, item.Title, false,
            choice?.AudioStreamId, choice?.SubtitleStreamId, (choice?.OffsetSeconds ?? 0) * 1000L, default)
        {
            Source = _source,
            Detail = detail,
            DurationMs = item.DurationMs ?? 0,
        });
    }

    // The receiver finished a track or episode: the next one of the album or season starts, or nothing does and it is over.
    private async Task<bool> AdvanceAsync(string deviceId)
    {
        if (_nowPlaying.Find(deviceId) is not { } playing || _nowPlaying.Queue(deviceId) is not { } queue || queue.Position + 1 >= queue.Tracks.Count)
            return false;
        var next = queue with { Position = queue.Position + 1 };
        try
        {
            await StartAsync(playing.AccountId, next.Tracks[next.Position], deviceId, null, next.Detail, CancellationToken.None);
            _nowPlaying.SetQueue(deviceId, next);
            return true;
        }
        catch (Exception e) when (e is HubException or PlexException or JellyfinException or AirPlayException)
        {
            _log.LogWarning(e, "Could not go on to the next item of {Album} on {Device}", queue.Album.Title, deviceId);
            return false;
        }
    }

    public void Dispose() => _nowPlaying.Advance.TryRemove(_source, out _);
}
