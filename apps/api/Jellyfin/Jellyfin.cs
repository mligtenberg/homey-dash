using HomeyDash.Api.Plex;

namespace HomeyDash.Api.Jellyfin;

// The Jellyfin section of the configuration.
public sealed class JellyfinOptions
{
    // Runs against FakeJellyfin instead of a Jellyfin server, for development and tests. Never a fallback.
    public bool Fake { get; set; }
}

/// <summary>
/// A Jellyfin account (ADR-0017): the server's address and an API key made in Jellyfin's dashboard, set up in Management and
/// kept in the database like an Immich account. An API key belongs to no user, so HomeyDash uses the server as UserId, the
/// first administrator when the key was checked: what is watched and resumed is that user's. A home can have several, told apart by their names.
/// </summary>
public sealed record JellyfinAccount(string Address, string ApiKey)
{
    public int Id { get; init; }
    public string Name { get; init; } = "Jellyfin";
    public string UserId { get; init; } = "";
    public string? Username { get; init; }
    public string? ServerName { get; init; }

    public JellyfinConnection Connection => new(Address, ApiKey, UserId);
}

// The Jellyfin accounts in use, oldest first. Only the fake's when the configuration sets Jellyfin:Fake.
public sealed class JellyfinAccounts
{
    private volatile IReadOnlyList<JellyfinAccount> _all = [];

    // Raised after the accounts changed, for the watcher to start or stop watching them.
    public event Action? Changed;

    public IReadOnlyList<JellyfinAccount> All => _all;

    public JellyfinAccount? Find(int? id) => id is null ? null : _all.FirstOrDefault(a => a.Id == id);

    // The tile's account (settings.account), or the oldest when it names none.
    public JellyfinAccount? For(int? id) => id is null ? _all.FirstOrDefault() : Find(id);

    public void Set(IEnumerable<JellyfinAccount> accounts)
    {
        _all = accounts.OrderBy(a => a.Id).ToList();
        Changed?.Invoke();
    }
}

// Where the server is, the key to it, and the user it is used as.
public sealed record JellyfinConnection(string Address, string ApiKey, string UserId);

// What checking an address and key finds: the server's name and the user HomeyDash uses it as.
public sealed record JellyfinServerInfo(string ServerName, string UserId, string Username);

/// <summary>
/// What HomeyDash does with a Jellyfin server. Items, sessions and libraries come in the same shapes as Plex's
/// (ADR-0009), so the media tiles show either. Pictures are paths such as <c>/Items/{id}/Images/Primary</c>, for
/// /api/jellyfin/image.
/// </summary>
public interface IJellyfin
{
    // Checks the address and key, and finds the user to use the server as. A JellyfinException says what is wrong.
    Task<JellyfinServerInfo> CheckAsync(string address, string apiKey, CancellationToken ct);

    // What plays now. A session's PlayerId is its device, which stays the same; its Id is the session, which commands go to.
    Task<IReadOnlyList<PlexSession>> SessionsAsync(JellyfinConnection server, CancellationToken ct);

    // The libraries of movies, shows and music, each with its newest items.
    Task<IReadOnlyList<PlexLibrary>> LibrariesAsync(JellyfinConnection server, int recent, CancellationToken ct);

    // One page of a library alphabetically: films, series or albums.
    Task<PlexPage> LibraryItemsAsync(JellyfinConnection server, string libraryId, string libraryType, int start, int size, CancellationToken ct);

    Task<IReadOnlyList<PlexItem>> SearchAsync(JellyfinConnection server, string query, string? libraryId, int limit, CancellationToken ct);

    // A show's seasons, a season's episodes, an album's tracks; nothing for anything else.
    Task<IReadOnlyList<PlexItem>> ChildrenAsync(JellyfinConnection server, string itemId, CancellationToken ct);

    Task<PlexItem?> ItemAsync(JellyfinConnection server, string itemId, CancellationToken ct);

    // A person from a cast: their biography and the films and series of the server they are in.
    Task<PlexPerson> PersonAsync(JellyfinConnection server, PlexActor actor, CancellationToken ct);

    // A track's file, or a show's theme song (theme); range is the request's Range header. Null when there is none.
    Task<PlexAudio?> AudioAsync(JellyfinConnection server, string itemId, bool theme, string? range, CancellationToken ct);

    // One file of a movie's or episode's HLS stream (JellyfinStream): its playlist, which starts a stream, or what that names, with the
    // query it names it with. Null when there is no such item or file.
    Task<PlexAudio?> HlsAsync(JellyfinConnection server, string itemId, string file, string query, CancellationToken ct);

    // Where this screen's own player is in an item, kept as the user's resume point; a stop near the end marks it watched.
    Task ReportAsync(JellyfinConnection server, string itemId, string state, long timeMs, long durationMs, CancellationToken ct);

    Task<(Stream Content, string ContentType)?> ImageAsync(JellyfinConnection server, string path, int width, int height, CancellationToken ct);

    // To a session's player, which must take remote control.
    Task ControlAsync(JellyfinConnection server, string sessionId, PlexCommand command, CancellationToken ct);
}

// The server could not be reached, or refused. The message says what to do about it.
public class JellyfinException(string message, Exception? inner = null) : Exception(message, inner);
