using System.Text.RegularExpressions;
using HomeyDash.Api.Plex;

namespace HomeyDash.Api.Jellyfin;

/// <summary>
/// A Jellyfin server that needs none, used when the configuration sets Jellyfin:Fake. It holds FakePlex's films, series and
/// music, with Jellyfin's picture paths, and the same two things playing; commands to them work.
/// </summary>
public sealed partial class FakeJellyfin(TimeProvider time) : IJellyfin
{
    public const string UserId = "fake-user";

    public static readonly JellyfinAccount Account = new("http://fake-jellyfin:8096", "fake-key")
    {
        Id = 1, Name = "Fake Jellyfin", UserId = UserId, Username = "fake-jellyfin", ServerName = "Fake Jellyfin",
    };

    private readonly FakePlex _plex = new(time);
    private static readonly PlexConnection Server = new("http://fake-plex:32400", "fake-token", "fake-client");

    public Task<JellyfinServerInfo> CheckAsync(string address, string apiKey, CancellationToken ct) =>
        Task.FromResult(new JellyfinServerInfo("Fake Jellyfin", UserId, "fake-jellyfin"));

    public async Task<IReadOnlyList<PlexSession>> SessionsAsync(JellyfinConnection server, CancellationToken ct) =>
        (await _plex.SessionsAsync(Server, ct)).Select(s => s with { Image = Path(s.Image), Art = Path(s.Art) }).ToList();

    public async Task<IReadOnlyList<PlexLibrary>> LibrariesAsync(JellyfinConnection server, int recent, CancellationToken ct) =>
        (await _plex.LibrariesAsync(Server, recent, ct)).Select(l => l with { Recent = Items(l.Recent), Titles = Items(l.Titles) }).ToList();

    public async Task<PlexPage> LibraryItemsAsync(JellyfinConnection server, string libraryId, string libraryType, int start, int size, CancellationToken ct)
    {
        var page = await _plex.LibraryItemsAsync(Server, libraryId, libraryType, start, size, ct);
        return page with { Items = Items(page.Items) };
    }

    public async Task<IReadOnlyList<PlexItem>> SearchAsync(JellyfinConnection server, string query, string? libraryId, int limit, CancellationToken ct) =>
        Items(await _plex.SearchAsync(Server, query, libraryId, limit, ct));

    public async Task<IReadOnlyList<PlexItem>> ChildrenAsync(JellyfinConnection server, string itemId, CancellationToken ct) =>
        Items(await _plex.ChildrenAsync(Server, itemId, ct));

    public async Task<PlexItem?> ItemAsync(JellyfinConnection server, string itemId, CancellationToken ct) =>
        await _plex.ItemAsync(Server, itemId, ct) is { } item ? Item(item) : null;

    public async Task<PlexPerson> PersonAsync(JellyfinConnection server, PlexActor actor, CancellationToken ct)
    {
        var person = await _plex.PersonAsync(Server, actor, ct);
        return person with { Roles = null, Works = Items(person.Works) };
    }

    public Task<PlexAudio?> AudioAsync(JellyfinConnection server, string itemId, bool theme, string? range, CancellationToken ct) =>
        _plex.AudioAsync(Server, itemId, theme, range, ct);

    public Task<PlexAudio?> VideoAsync(JellyfinConnection server, string itemId, CancellationToken ct) => _plex.VideoAsync(Server, itemId, ct);

    // What screens reported, to see in tests.
    public List<(string ItemId, string State, long TimeMs)> Reports => _plex.Reports;

    public Task ReportAsync(JellyfinConnection server, string itemId, string state, long timeMs, long durationMs, CancellationToken ct) =>
        _plex.ReportAsync(Server, itemId, state, timeMs, durationMs, ct);

    public Task<(Stream Content, string ContentType)?> ImageAsync(JellyfinConnection server, string path, int width, int height, CancellationToken ct) =>
        _plex.ImageAsync(Server, path, width, height, ct);

    public async Task ControlAsync(JellyfinConnection server, string sessionId, PlexCommand command, CancellationToken ct)
    {
        var session = (await _plex.SessionsAsync(Server, ct)).FirstOrDefault(s => s.Id == sessionId)
            ?? throw new JellyfinException("That player isn't playing anything.");
        await _plex.ControlAsync(Server, session.PlayerId, command, session.Kind, ct);
    }

    private static List<PlexItem> Items(IEnumerable<PlexItem> items) => items.Select(Item).ToList();

    private static PlexItem Item(PlexItem item) => item with
    {
        Image = Path(item.Image),
        Art = Path(item.Art),
        Cast = item.Cast.Select(a => a with { Image = Path(a.Image), Id = a.Id ?? a.Name, Key = null }).ToList(),
    };

    // FakePlex's /library/metadata/101/thumb as Jellyfin's /Items/101/Images/Primary, its art as the backdrop.
    private static string? Path(string? path) =>
        path is not null && PlexPicture().Match(path) is { Success: true } m
            ? $"/Items/{m.Groups[1].Value}/Images/{(m.Groups[2].Value == "art" ? "Backdrop" : "Primary")}"
            : null;

    [GeneratedRegex(@"^/library/metadata/(\d+)/(\w+)")]
    private static partial Regex PlexPicture();
}
