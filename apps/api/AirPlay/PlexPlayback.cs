using HomeyDash.Api.Plex;
using Microsoft.AspNetCore.SignalR;

namespace HomeyDash.Api.AirPlay;

/// <summary>Plays what a Plex account holds on an AirPlay receiver, which fetches the stream from the Plex server itself.</summary>
public sealed class PlexPlayback(PlexAccounts accounts, PlexWatcher watcher, IPlex plex, PlexOptions plexOptions, AirPlayOptions options,
    IAirPlay airPlay, AirPlayNow nowPlaying, IHttpClientFactory httpClients, ILogger<PlexPlayback> log)
    : MediaPlayback("plex", "Plex", options, airPlay, nowPlaying, log)
{
    private PlexConnection Server(int accountId) =>
        accounts.Find(accountId)?.Connection ?? throw new HubException("Sign in with Plex under Accounts first.");

    // Anything the server has: what the library lists as new, or what a search found.
    protected override async Task<PlexItem?> ItemAsync(int accountId, string itemId, CancellationToken ct)
    {
        var server = Server(accountId);
        return watcher.Snapshot.Accounts.FirstOrDefault(a => a.AccountId == accountId)?.Libraries
            .SelectMany(l => l.Recent).FirstOrDefault(i => i.Id == itemId) ?? await plex.ItemAsync(server, itemId, ct);
    }

    protected override Task<IReadOnlyList<PlexItem>> ChildrenAsync(int accountId, string itemId, CancellationToken ct) =>
        plex.ChildrenAsync(Server(accountId), itemId, ct);

    protected override async Task<string> StreamAsync(int accountId, PlexItem item, PlexStreamChoice? choice, CancellationToken ct)
    {
        var server = Server(accountId);
        string Build(PlexConnection from, string? session, bool copyVideo) => item.Kind == "track"
            ? PlexStream.AudioUrl(from, item.Id, session)
            : PlexStream.Url(from, item.Id, session, copyVideo, choice);
        if (plexOptions.Fake) return Build(server, null, true);
        // A receiver that cannot play what it is given starts and stops at once, saying nothing; the server's
        // answer says why, so find out first.
        var http = httpClients.CreateClient(PlexClient.HttpClientName);
        var (receiver, source, copyVideo) = await PlexStream.PrepareAsync(http, server, item.Id, ct);
        var session = Guid.NewGuid().ToString("N");
        var check = await PlexStreamCheck.RunAsync(http, receiver, Build(receiver, session, copyVideo), session, source,
            copyVideo && choice?.SubtitleStreamId is null, ct);
        if (!check.Ok) throw new HubException(check.Summary);
        return Build(receiver, null, copyVideo);
    }
}
