using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using HomeyDash.Api.Plex;
using Microsoft.AspNetCore.WebUtilities;

namespace HomeyDash.Api.Jellyfin;

/// <summary>
/// A Jellyfin server (10.9 or newer) over its HTTP API, with an API key. The key belongs to no user, so everything a user
/// sees (what is watched, where to resume) is asked for as the account's UserId.
/// </summary>
public sealed class JellyfinClient(IHttpClientFactory httpFactory, TimeProvider time) : IJellyfin
{
    public const string HttpClientName = "Jellyfin";

    // Jellyfin counts time in ticks of 100 ns.
    private const long TicksPerMs = 10_000;

    private const string ItemFields = "Overview,Genres,DateCreated,People,ProductionLocations";

    private HttpClient Http() => httpFactory.CreateClient(HttpClientName);

    public async Task<JellyfinServerInfo> CheckAsync(string address, string apiKey, CancellationToken ct)
    {
        var info = await SendAsync(HttpMethod.Get, address, apiKey, "/System/Info", null, ct);
        var users = await SendAsync(HttpMethod.Get, address, apiKey, "/Users", null, ct);
        var all = users.ValueKind == JsonValueKind.Array ? users.EnumerateArray().ToList() : [];
        var user = all.FirstOrDefault(u => u.TryGetProperty("Policy", out var p) && p.TryGetProperty("IsAdministrator", out var admin) && admin.ValueKind == JsonValueKind.True);
        if (user.ValueKind != JsonValueKind.Object) user = all.FirstOrDefault();
        if (user.ValueKind != JsonValueKind.Object) throw new JellyfinException("The Jellyfin server has no users yet. Finish setting it up first.");
        return new JellyfinServerInfo(Str(info, "ServerName") ?? "Jellyfin", Str(user, "Id")!, Str(user, "Name") ?? "");
    }

    public async Task<IReadOnlyList<PlexSession>> SessionsAsync(JellyfinConnection server, CancellationToken ct)
    {
        var json = await GetAsync(server, "/Sessions?activeWithinSeconds=960", ct);
        var now = time.GetUtcNow();
        if (json.ValueKind != JsonValueKind.Array) return [];
        return json.EnumerateArray()
            .Where(s => s.TryGetProperty("NowPlayingItem", out var item) && item.ValueKind == JsonValueKind.Object)
            .Select(s =>
            {
                var item = s.GetProperty("NowPlayingItem");
                var state = s.TryGetProperty("PlayState", out var p) ? p : default;
                var paused = state.ValueKind == JsonValueKind.Object && state.TryGetProperty("IsPaused", out var isPaused) && isPaused.ValueKind == JsonValueKind.True;
                var kind = Kind(Str(item, "Type"));
                return new PlexSession(
                    Str(s, "Id") ?? "",
                    kind is "movie" or "episode" or "track" ? kind : "other",
                    Str(item, "Name") ?? "",
                    Subtitle(item),
                    Poster(item),
                    Backdrop(item),
                    Long(item, "RunTimeTicks") / TicksPerMs,
                    (state.ValueKind == JsonValueKind.Object ? Long(state, "PositionTicks") : 0) / TicksPerMs,
                    now,
                    paused ? "paused" : "playing",
                    Str(s, "UserName"),
                    Str(s, "DeviceId") ?? Str(s, "Id") ?? "",
                    Str(s, "DeviceName") ?? Str(s, "Client") ?? "Player");
            })
            .ToList();
    }

    public async Task<IReadOnlyList<PlexLibrary>> LibrariesAsync(JellyfinConnection server, int recent, CancellationToken ct)
    {
        var views = await GetAsync(server, $"/UserViews?userId={server.UserId}", ct);
        List<PlexLibrary> libraries = [];
        foreach (var view in Items(views))
        {
            var type = Str(view, "CollectionType") switch { "movies" => "movie", "tvshows" => "show", "music" => "artist", _ => null };
            if (type is null || Str(view, "Id") is not { } id) continue;
            var newest = await GetAsync(server, ItemsPath(server, id, type == "show" ? "Episode,Movie" : type == "artist" ? "MusicAlbum" : "Movie",
                "DateCreated", descending: true, 0, recent), ct);
            var titles = await GetAsync(server, ItemsPath(server, id, Titles(type), "DateCreated", descending: true, 0, recent), ct);
            libraries.Add(new PlexLibrary(id, Str(view, "Name") ?? "Library", type, Items(newest).Select(ToItem).ToList())
            {
                Count = (int)Long(titles, "TotalRecordCount"),
                Titles = Items(titles).Select(ToItem).ToList(),
            });
        }
        return libraries;
    }

    public async Task<PlexPage> LibraryItemsAsync(JellyfinConnection server, string libraryId, string libraryType, int start, int size, CancellationToken ct)
    {
        var json = await GetAsync(server, ItemsPath(server, libraryId, Titles(libraryType), "SortName", descending: false, start, size), ct);
        return new PlexPage(Items(json).Select(ToItem).ToList(), (int)Long(json, "TotalRecordCount"));
    }

    public async Task<IReadOnlyList<PlexItem>> SearchAsync(JellyfinConnection server, string query, string? libraryId, int limit, CancellationToken ct)
    {
        var path = QueryHelpers.AddQueryString("/Items", new Dictionary<string, string?>
        {
            ["userId"] = server.UserId,
            ["searchTerm"] = query,
            ["recursive"] = "true",
            ["includeItemTypes"] = "Movie,Series,MusicAlbum,Episode,Audio",
            ["fields"] = ItemFields,
            ["limit"] = limit.ToString(CultureInfo.InvariantCulture),
            ["parentId"] = libraryId,
        });
        return Items(await GetAsync(server, path, ct)).Select(ToItem).ToList();
    }

    public async Task<IReadOnlyList<PlexItem>> ChildrenAsync(JellyfinConnection server, string itemId, CancellationToken ct)
    {
        var path = $"/Items?userId={server.UserId}&parentId={Uri.EscapeDataString(itemId)}&includeItemTypes=Season,Episode,Audio"
            + $"&sortBy=ParentIndexNumber,IndexNumber,SortName&fields={ItemFields}";
        return Items(await GetAsync(server, path, ct)).Select(ToItem).ToList();
    }

    public async Task<PlexItem?> ItemAsync(JellyfinConnection server, string itemId, CancellationToken ct)
    {
        try
        {
            var json = await GetAsync(server, $"/Items/{Uri.EscapeDataString(itemId)}?userId={server.UserId}", ct);
            return json.ValueKind == JsonValueKind.Object ? ToItem(json) : null;
        }
        catch (JellyfinNotFoundException)
        {
            return null;
        }
    }

    public async Task<PlexPerson> PersonAsync(JellyfinConnection server, PlexActor actor, CancellationToken ct)
    {
        string? bio = null, born = null, died = null, place = null;
        if (actor.Id is { } id)
        {
            var person = await GetAsync(server, $"/Items/{Uri.EscapeDataString(id)}?userId={server.UserId}", ct);
            bio = Str(person, "Overview");
            var birth = Day(Str(person, "PremiereDate"));
            var death = Day(Str(person, "EndDate"));
            var today = DateOnly.FromDateTime(time.GetUtcNow().UtcDateTime);
            if (birth is { } b) born = death is null ? $"{Written(b)} ({Age(b, today)} years)" : Written(b);
            if (death is { } d) died = birth is { } b2 ? $"{Written(d)} (aged {Age(b2, d)})" : Written(d);
            place = person.TryGetProperty("ProductionLocations", out var places) && places.ValueKind == JsonValueKind.Array && places.GetArrayLength() > 0
                ? places[0].GetString() : null;
        }
        var works = actor.Id is null ? [] : Items(await GetAsync(server,
            $"/Items?userId={server.UserId}&personIds={Uri.EscapeDataString(actor.Id)}&recursive=true&includeItemTypes=Movie,Series&sortBy=PremiereDate&sortOrder=Descending&fields={ItemFields}",
            ct)).Select(ToItem).ToList();
        return new PlexPerson(actor.Name, actor.Image, bio, born, died, place, null, works);
    }

    public async Task<PlexAudio?> AudioAsync(JellyfinConnection server, string itemId, bool theme, string? range, CancellationToken ct)
    {
        var id = itemId;
        if (theme)
        {
            var themes = await GetAsync(server, $"/Items/{Uri.EscapeDataString(itemId)}/ThemeSongs?userId={server.UserId}&inheritFromParent=true", ct);
            if (Items(themes).Select(t => Str(t, "Id")).FirstOrDefault() is not { } themeId) return null;
            id = themeId;
        }
        return await StreamAsync(server, $"/Audio/{Uri.EscapeDataString(id)}/stream?static=true", range, "audio/mpeg", ct);
    }

    public Task<PlexAudio?> HlsAsync(JellyfinConnection server, string itemId, string file, string query, CancellationToken ct) =>
        // The key goes in the header, so the playlists don't repeat it to a screen.
        StreamAsync(server, file == JellyfinStream.Playlist ? JellyfinStream.PlaylistPath(itemId) : $"/Videos/{Uri.EscapeDataString(itemId)}/{file}{query}",
            null, file.EndsWith(".m3u8") ? "application/vnd.apple.mpegurl" : file.EndsWith(".ts") ? "video/mp2t" : "video/mp4", ct);

    public async Task ReportAsync(JellyfinConnection server, string itemId, string state, long timeMs, long durationMs, CancellationToken ct)
    {
        // A key plays nothing itself, so what this screen played is kept as the user's own data of the item.
        if (state == "playing") return;
        var done = state == "stopped" && durationMs > 0 && timeMs >= durationMs * 0.9;
        object body = done ? new { Played = true, PlaybackPositionTicks = 0L } : new { PlaybackPositionTicks = timeMs * TicksPerMs };
        await SendAsync(HttpMethod.Post, server.Address, server.ApiKey, $"/UserItems/{Uri.EscapeDataString(itemId)}/UserData?userId={server.UserId}", body, ct);
    }

    public async Task<(Stream Content, string ContentType)?> ImageAsync(JellyfinConnection server, string path, int width, int height, CancellationToken ct)
    {
        using var request = Request(HttpMethod.Get, server.Address + path + $"?fillWidth={width}&fillHeight={height}&quality=90", server.ApiKey);
        HttpResponseMessage response;
        try
        {
            response = await Http().SendAsync(request, HttpCompletionOption.ResponseHeadersRead, ct);
        }
        catch (HttpRequestException e)
        {
            throw Unreachable(e);
        }
        if (!response.IsSuccessStatusCode)
        {
            response.Dispose();
            return null;
        }
        return (await response.Content.ReadAsStreamAsync(ct), response.Content.Headers.ContentType?.MediaType ?? "image/jpeg");
    }

    public async Task ControlAsync(JellyfinConnection server, string sessionId, PlexCommand command, CancellationToken ct)
    {
        var name = command switch
        {
            PlexCommand.Play => "Unpause",
            PlexCommand.Pause => "Pause",
            PlexCommand.SkipNext => "NextTrack",
            _ => "PreviousTrack",
        };
        try
        {
            await SendAsync(HttpMethod.Post, server.Address, server.ApiKey, $"/Sessions/{Uri.EscapeDataString(sessionId)}/Playing/{name}", null, ct);
        }
        catch (JellyfinNotFoundException)
        {
            throw new JellyfinException("This player doesn't take remote control. Use a Jellyfin app that does, such as Jellyfin Media Player or the web app.");
        }
    }

    private static string Titles(string libraryType) => libraryType switch { "show" => "Series", "artist" => "MusicAlbum", _ => "Movie" };

    private static string ItemsPath(JellyfinConnection server, string parentId, string types, string sortBy, bool descending, int start, int limit) =>
        $"/Items?userId={server.UserId}&parentId={Uri.EscapeDataString(parentId)}&recursive=true&includeItemTypes={types}"
        + $"&sortBy={sortBy}&sortOrder={(descending ? "Descending" : "Ascending")}&startIndex={start}&limit={limit}&fields={ItemFields}&enableTotalRecordCount=true";

    private async Task<PlexAudio?> StreamAsync(JellyfinConnection server, string path, string? range, string fallbackType, CancellationToken ct)
    {
        var request = Request(HttpMethod.Get, server.Address + path, server.ApiKey);
        request.Headers.Accept.Clear();
        request.Headers.Accept.ParseAdd("*/*");
        if (range is not null) request.Headers.TryAddWithoutValidation("Range", range);
        HttpResponseMessage response;
        try
        {
            response = await Http().SendAsync(request, HttpCompletionOption.ResponseHeadersRead, ct);
        }
        catch (HttpRequestException e)
        {
            throw Unreachable(e);
        }
        if (response.StatusCode is not (HttpStatusCode.OK or HttpStatusCode.PartialContent))
        {
            response.Dispose();
            return null;
        }
        var type = response.Content.Headers.ContentType?.MediaType is { Length: > 0 } named && named != "application/octet-stream" ? named : fallbackType;
        return new PlexAudio(await response.Content.ReadAsStreamAsync(ct), type, (int)response.StatusCode,
            response.Content.Headers.ContentLength, response.Content.Headers.ContentRange?.ToString());
    }

    private static PlexItem ToItem(JsonElement m)
    {
        var id = Str(m, "Id") ?? "";
        var kind = Kind(Str(m, "Type"));
        var data = m.TryGetProperty("UserData", out var u) ? u : default;
        var played = data.ValueKind == JsonValueKind.Object && data.TryGetProperty("Played", out var p) && p.ValueKind == JsonValueKind.True;
        return new PlexItem(id, kind, Str(m, "Name") ?? "", kind == "season" ? Str(m, "SeriesName") : Subtitle(m), Poster(m),
            DateTimeOffset.TryParse(Str(m, "DateCreated"), CultureInfo.InvariantCulture, out var added) ? added : DateTimeOffset.UnixEpoch)
        {
            Summary = Str(m, "Overview"),
            Year = m.TryGetProperty("ProductionYear", out var year) && year.ValueKind == JsonValueKind.Number ? year.GetInt32() : null,
            DurationMs = m.TryGetProperty("RunTimeTicks", out var ticks) && ticks.ValueKind == JsonValueKind.Number ? ticks.GetInt64() / TicksPerMs : null,
            Rating = m.TryGetProperty("CommunityRating", out var rating) && rating.ValueKind == JsonValueKind.Number ? Math.Round(rating.GetDouble(), 1) : null,
            ContentRating = Str(m, "OfficialRating"),
            Genres = m.TryGetProperty("Genres", out var genres) && genres.ValueKind == JsonValueKind.Array
                ? genres.EnumerateArray().Select(g => g.GetString()).OfType<string>().ToList() : [],
            Cast = m.TryGetProperty("People", out var people) && people.ValueKind == JsonValueKind.Array
                ? people.EnumerateArray().Where(a => Str(a, "Type") == "Actor").Take(30).Select(a => new PlexActor(
                    Str(a, "Name") ?? "", Str(a, "Role") is { Length: > 0 } role ? role : null,
                    Str(a, "PrimaryImageTag") is not null && Str(a, "Id") is { } personId ? $"/Items/{personId}/Images/Primary" : null,
                    Str(a, "Id"))).ToList()
                : [],
            Art = Backdrop(m),
            Watched = played,
            Index = m.TryGetProperty("IndexNumber", out var index) && index.ValueKind == JsonValueKind.Number ? index.GetInt32() : null,
        };
    }

    // An item's own poster, else its show's, season's or album's.
    private static string? Poster(JsonElement m)
    {
        if (m.TryGetProperty("ImageTags", out var tags) && tags.ValueKind == JsonValueKind.Object && tags.TryGetProperty("Primary", out _)
            && Kind(Str(m, "Type")) != "episode")
            return $"/Items/{Str(m, "Id")}/Images/Primary";
        if (Str(m, "SeriesPrimaryImageTag") is not null && Str(m, "SeriesId") is { } series) return $"/Items/{series}/Images/Primary";
        if (Str(m, "AlbumPrimaryImageTag") is not null && Str(m, "AlbumId") is { } album) return $"/Items/{album}/Images/Primary";
        if (Str(m, "ParentPrimaryImageItemId") is { } parent) return $"/Items/{parent}/Images/Primary";
        return tags.ValueKind == JsonValueKind.Object && tags.TryGetProperty("Primary", out _) ? $"/Items/{Str(m, "Id")}/Images/Primary" : null;
    }

    private static string? Backdrop(JsonElement m) =>
        m.TryGetProperty("BackdropImageTags", out var own) && own.ValueKind == JsonValueKind.Array && own.GetArrayLength() > 0 ? $"/Items/{Str(m, "Id")}/Images/Backdrop"
        : Str(m, "ParentBackdropItemId") is { } parent ? $"/Items/{parent}/Images/Backdrop"
        : null;

    private static string Kind(string? type) => type switch
    {
        "Movie" => "movie",
        "Series" => "show",
        "Season" => "season",
        "Episode" => "episode",
        "MusicAlbum" => "album",
        "Audio" => "track",
        _ => "other",
    };

    private static string? Subtitle(JsonElement m) => Str(m, "Type") switch
    {
        "Episode" => string.Join(" · ", new[]
        {
            Str(m, "SeriesName"),
            m.TryGetProperty("ParentIndexNumber", out _) && m.TryGetProperty("IndexNumber", out _) ? $"S{Long(m, "ParentIndexNumber")} E{Long(m, "IndexNumber")}" : null,
        }.OfType<string>()),
        "Audio" => string.Join(" — ", new[] { Str(m, "AlbumArtist") ?? FirstArtist(m), Str(m, "Album") }.OfType<string>()),
        "MusicAlbum" => Str(m, "AlbumArtist") ?? FirstArtist(m),
        "Movie" or "Series" => m.TryGetProperty("ProductionYear", out _) ? Long(m, "ProductionYear").ToString(CultureInfo.InvariantCulture) : null,
        _ => null,
    };

    private static string? FirstArtist(JsonElement m) =>
        m.TryGetProperty("Artists", out var artists) && artists.ValueKind == JsonValueKind.Array && artists.GetArrayLength() > 0 ? artists[0].GetString() : null;

    private static DateOnly? Day(string? date) =>
        DateTimeOffset.TryParse(date, CultureInfo.InvariantCulture, out var at) ? DateOnly.FromDateTime(at.UtcDateTime) : null;

    private static string Written(DateOnly day) => day.ToString("d MMMM yyyy", CultureInfo.InvariantCulture);

    private static int Age(DateOnly born, DateOnly on) => on.Year - born.Year - (on < born.AddYears(on.Year - born.Year) ? 1 : 0);

    private static IEnumerable<JsonElement> Items(JsonElement json) =>
        json.ValueKind == JsonValueKind.Object && json.TryGetProperty("Items", out var items) && items.ValueKind == JsonValueKind.Array ? items.EnumerateArray() : [];

    private static HttpRequestMessage Request(HttpMethod method, string url, string apiKey)
    {
        var request = new HttpRequestMessage(method, url);
        request.Headers.Accept.ParseAdd("application/json");
        request.Headers.TryAddWithoutValidation("Authorization",
            $"MediaBrowser Token=\"{apiKey}\", Client=\"HomeyDash\", Device=\"HomeyDash\", DeviceId=\"homeydash\", Version=\"1.0\"");
        return request;
    }

    private Task<JsonElement> GetAsync(JellyfinConnection server, string path, CancellationToken ct) =>
        SendAsync(HttpMethod.Get, server.Address, server.ApiKey, path, null, ct);

    private async Task<JsonElement> SendAsync(HttpMethod method, string address, string apiKey, string path, object? body, CancellationToken ct)
    {
        using var request = Request(method, address + path, apiKey);
        if (body is not null) request.Content = JsonContent.Create(body);
        HttpResponseMessage response;
        try
        {
            response = await Http().SendAsync(request, ct);
        }
        catch (HttpRequestException e)
        {
            throw Unreachable(e);
        }
        using (response)
        {
            if (response.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden)
                throw new JellyfinException("Jellyfin doesn't accept the API key. Make a new one in Jellyfin's dashboard under API Keys.");
            if (response.StatusCode == HttpStatusCode.NotFound)
                throw new JellyfinNotFoundException($"Jellyfin has no {path.Split('?')[0]}.");
            if (!response.IsSuccessStatusCode)
                throw new JellyfinException($"Jellyfin answered {(int)response.StatusCode} to {path.Split('?')[0]}.");
            try
            {
                if (response.Content.Headers.ContentLength == 0 || response.StatusCode == HttpStatusCode.NoContent) return default;
                await using var stream = await response.Content.ReadAsStreamAsync(ct);
                return await JsonSerializer.DeserializeAsync<JsonElement?>(stream, cancellationToken: ct) ?? default;
            }
            catch (JsonException e)
            {
                throw new JellyfinException("That address answers, but not as a Jellyfin server.", e);
            }
        }
    }

    private static JellyfinException Unreachable(HttpRequestException e) =>
        new("Could not reach Jellyfin. Check the address, that the server is running, and that HomeyDash can reach it.", e);

    private static long Long(JsonElement json, string name) =>
        json.ValueKind == JsonValueKind.Object && json.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.Number ? value.GetInt64() : 0;

    private static string? Str(JsonElement json, string name) =>
        json.ValueKind == JsonValueKind.Object && json.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;

    private sealed class JellyfinNotFoundException(string message) : JellyfinException(message);
}
