using HomeyDash.Api.Homey;
using HomeyDash.Api.Jellyfin;
using HomeyDash.Api.Photos;
using HomeyDash.Api.Plex;
using HomeyDash.Api.Rules;

namespace HomeyDash.Api.Dashboards;

/// <summary>
/// What tiles can point at: things in Homey, photo sets (ADR-0008), Plex's players and libraries (ADR-0009) and the weather
/// where a Homey is (ADR-0013); and the
/// signals a logic tile's rules use (ADR-0010).
/// </summary>
public sealed class TargetCatalog(Homeys homeys, PhotoSetIndex photoSets, PlexWatcher plex, JellyfinWatcher jellyfin, RuleEngine rules)
{
    public const string PlexPlayerPrefix = "plex-player:";
    public const string PlexLibraryPrefix = "plex-library:";
    public const string AnyPlexPlayer = PlexPlayerPrefix + "any";
    public const string AllPlexLibraries = PlexLibraryPrefix + "all";
    public const string JellyfinPlayerPrefix = "jellyfin-player:";
    public const string JellyfinLibraryPrefix = "jellyfin-library:";
    public const string AnyJellyfinPlayer = JellyfinPlayerPrefix + "any";
    public const string AllJellyfinLibraries = JellyfinLibraryPrefix + "all";
    public const string WeatherPrefix = "weather:";
    public const string WeatherHere = WeatherPrefix + "here";
    public const string WeatherPlace = WeatherPrefix + "place";
    public const string EnergyHome = "energy:home";

    // Whether a target exists in the tile's account (settings.account; null for the oldest of its kind); null while
    // that cannot be told, such as before Homey's or Plex's data first arrived.
    public bool? Knows(string target, int? account = null) =>
        PhotoSet.TryParseTarget(target, out var id) ? photoSets.Contains(id)
        : target.StartsWith(PlexPlayerPrefix, StringComparison.Ordinal) || target.StartsWith(PlexLibraryPrefix, StringComparison.Ordinal)
            ? KnowsMedia(plex.Overview(account), target, account, PlexPlayerPrefix, PlexLibraryPrefix)
        : target.StartsWith(JellyfinPlayerPrefix, StringComparison.Ordinal) || target.StartsWith(JellyfinLibraryPrefix, StringComparison.Ordinal)
            ? KnowsMedia(jellyfin.Overview(account), target, account, JellyfinPlayerPrefix, JellyfinLibraryPrefix)
        : target.StartsWith(WeatherPrefix, StringComparison.Ordinal) ? KnowsWeather(target, account)
        : target == EnergyHome ? KnowsEnergy(account)
        : KnowsHomey(target, account);

    // Whether a signal exists; null while that can't be told yet.
    public bool? KnowsSignal(string signalId) => rules.Knows(signalId);

    // As with Plex, a tile naming a removed account is missing.
    private bool? KnowsHomey(string target, int? account) =>
        homeys.For(account)?.State is not { } homey ? account is null ? null : false
        : homey.Loaded ? homey.Knows(target)
        : null;

    // The weather where the tile's Homey is is missing only with that Homey's account; at a place of its own, never.
    private bool? KnowsWeather(string target, int? account) =>
        target == WeatherPlace ? true
        : target != WeatherHere ? false
        : homeys.For(account) is not null ? true
        : account is null ? null : false;

    // The energy report of the tile's Homey (ADR-0014) is missing only with that Homey's account.
    private bool? KnowsEnergy(int? account) =>
        homeys.For(account) is not null ? true : account is null ? null : false;

    // A tile naming an account that was removed is missing. Players come and go as they play, so one is never missing.
    // The same for Plex and Jellyfin (ADR-0017).
    private static bool? KnowsMedia(PlexOverview? overview, string target, int? account, string playerPrefix, string libraryPrefix) =>
        overview is null ? account is null ? null : false
        : target.StartsWith(playerPrefix, StringComparison.Ordinal) || target == libraryPrefix + "all" ? true
        : overview.Loaded ? overview.Libraries.Any(l => libraryPrefix + l.Id == target)
        : null;
}
