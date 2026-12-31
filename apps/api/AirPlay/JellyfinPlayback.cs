using HomeyDash.Api.Jellyfin;
using HomeyDash.Api.Plex;
using Microsoft.AspNetCore.SignalR;

namespace HomeyDash.Api.AirPlay;

/// <summary>
/// Plays what a Jellyfin account holds on an AirPlay receiver (ADR-0017), which fetches the stream from the Jellyfin server itself,
/// at the address the account has. There is no choice of audio or subtitles.
/// </summary>
public sealed class JellyfinPlayback(JellyfinAccounts accounts, IJellyfin jellyfin, JellyfinOptions jellyfinOptions, AirPlayOptions options,
    IAirPlay airPlay, AirPlayNow nowPlaying, IHttpClientFactory httpClients, ILogger<JellyfinPlayback> log)
    : MediaPlayback(Source, "Jellyfin", options, airPlay, nowPlaying, log)
{
    /// <summary>What <see cref="AirPlayPlayback.Source"/> says of what plays from Jellyfin.</summary>
    public const string Source = "jellyfin";

    private JellyfinConnection Server(int accountId) =>
        accounts.Find(accountId)?.Connection ?? throw new HubException("Set up Jellyfin under Accounts first.");

    protected override Task<PlexItem?> ItemAsync(int accountId, string itemId, CancellationToken ct) =>
        jellyfin.ItemAsync(Server(accountId), itemId, ct);

    protected override Task<IReadOnlyList<PlexItem>> ChildrenAsync(int accountId, string itemId, CancellationToken ct) =>
        jellyfin.ChildrenAsync(Server(accountId), itemId, ct);

    protected override async Task<string> StreamAsync(int accountId, PlexItem item, PlexStreamChoice? choice, CancellationToken ct)
    {
        var server = Server(accountId);
        var url = item.Kind == "track" ? JellyfinStream.AudioUrl(server, item.Id) : JellyfinStream.VideoUrl(server, item.Id);
        // A receiver says nothing about a stream it can't fetch, so fetch it first by the address it gets.
        if (!jellyfinOptions.Fake) await CheckAsync(new Uri(url), ct);
        return url;
    }

    // Follows the playlists to the first segment, as a receiver does; a track is one file. What the server made for it, the receiver gets.
    private async Task CheckAsync(Uri address, CancellationToken ct)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromSeconds(30));
        try
        {
            for (var next = address; next is not null;)
            {
                using var response = await httpClients.CreateClient(JellyfinClient.HttpClientName)
                    .GetAsync(next, HttpCompletionOption.ResponseHeadersRead, timeout.Token);
                if (!response.IsSuccessStatusCode) throw new HubException($"Jellyfin did not give the stream (HTTP {(int)response.StatusCode}).");
                if (!next.AbsolutePath.EndsWith(".m3u8", StringComparison.Ordinal)) return;
                var line = (await response.Content.ReadAsStringAsync(timeout.Token)).Split('\n').Select(l => l.Trim())
                    .FirstOrDefault(l => l.Length > 0 && !l.StartsWith('#')) ?? throw new HubException("Jellyfin's playlist names nothing to play.");
                next = new Uri(next, line);
            }
        }
        catch (Exception e) when (e is HttpRequestException or OperationCanceledException && !ct.IsCancellationRequested)
        {
            throw new HubException("Jellyfin did not give the stream (no answer).");
        }
    }
}
