namespace HomeyDash.Api.Jellyfin;

/// <summary>
/// Keeps the Jellyfin server told what was watched here, as PlexTimeline does for Plex: the screen's own player, and what plays on
/// an AirPlay receiver. A report that fails is only logged; playing goes on.
/// </summary>
public sealed class JellyfinTimeline(JellyfinAccounts accounts, IJellyfin jellyfin, ILogger<JellyfinTimeline> log)
{
    public async Task ReportAsync(int accountId, string itemId, string state, long timeMs, long durationMs, CancellationToken ct = default)
    {
        if (accounts.Find(accountId) is not { } account) return;
        try
        {
            await jellyfin.ReportAsync(account.Connection, itemId, state, Math.Max(0, timeMs), Math.Max(0, durationMs), ct);
        }
        catch (JellyfinException e)
        {
            log.LogWarning("Could not tell Jellyfin about {Item}: {Message}", itemId, e.Message);
        }
    }
}
