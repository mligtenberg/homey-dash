using System.Net;
using System.Text;
using System.Text.Json;
using HomeyDash.Api.Jellyfin;
using HomeyDash.Api.Plex;

namespace HomeyDash.Api.Tests.Jellyfin;

// JellyfinClient against a scripted Jellyfin server.
public class JellyfinClientTests
{
    private static readonly JellyfinConnection Server = new("http://192.168.1.40:8096", "api-key", "user-1");

    private sealed class ScriptedJellyfin(Func<HttpRequestMessage, HttpResponseMessage> answer) : HttpMessageHandler, IHttpClientFactory
    {
        public List<HttpRequestMessage> Requests { get; } = [];
        public List<string?> Bodies { get; } = [];

        public HttpClient CreateClient(string name) => new(this, disposeHandler: false);

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Requests.Add(request);
            Bodies.Add(request.Content is null ? null : await request.Content.ReadAsStringAsync(ct));
            return answer(request);
        }
    }

    private static HttpResponseMessage Json(object value, HttpStatusCode status = HttpStatusCode.OK) =>
        new(status) { Content = new StringContent(JsonSerializer.Serialize(value), Encoding.UTF8, "application/json") };

    private static JellyfinClient Client(ScriptedJellyfin jellyfin) => new(jellyfin, TimeProvider.System);

    [Fact]
    public async Task Checking_FindsTheServerAndItsFirstAdministrator_WithTheKey()
    {
        var jellyfin = new ScriptedJellyfin(request => request.RequestUri!.AbsolutePath == "/System/Info"
            ? Json(new { ServerName = "Attic" })
            : Json(new object[]
            {
                new { Id = "kid", Name = "Kids", Policy = new { IsAdministrator = false } },
                new { Id = "admin", Name = "Martin", Policy = new { IsAdministrator = true } },
            }));

        var info = await Client(jellyfin).CheckAsync("http://192.168.1.40:8096", "api-key", CancellationToken.None);

        Assert.Equal(new JellyfinServerInfo("Attic", "admin", "Martin"), info);
        Assert.Contains("Token=\"api-key\"", jellyfin.Requests[0].Headers.GetValues("Authorization").Single());
    }

    [Fact]
    public async Task ARefusedKey_SaysToMakeANewOne()
    {
        var jellyfin = new ScriptedJellyfin(_ => new HttpResponseMessage(HttpStatusCode.Unauthorized));

        var e = await Assert.ThrowsAsync<JellyfinException>(() => Client(jellyfin).CheckAsync("http://x", "bad", CancellationToken.None));
        Assert.Contains("API key", e.Message);
    }

    [Fact]
    public async Task Sessions_AreWhatPlays_ByDevice_InPlexsShape()
    {
        var jellyfin = new ScriptedJellyfin(_ => Json(new object[]
        {
            new
            {
                Id = "session-1", DeviceId = "tv", DeviceName = "Living room TV", UserName = "Martin",
                PlayState = new { PositionTicks = 600_000_000L, IsPaused = true },
                NowPlayingItem = new
                {
                    Id = "ep", Type = "Episode", Name = "Pilot", SeriesName = "Severance", SeriesId = "show", SeriesPrimaryImageTag = "t",
                    ParentIndexNumber = 1, IndexNumber = 1, RunTimeTicks = 30_000_000_000L, ParentBackdropItemId = "show",
                },
            },
            new { Id = "idle", DeviceId = "phone", DeviceName = "Phone" },
        }));

        var session = Assert.Single(await Client(jellyfin).SessionsAsync(Server, CancellationToken.None));

        Assert.Equal(("session-1", "tv", "Living room TV", "Martin"), (session.Id, session.PlayerId, session.PlayerName, session.User));
        Assert.Equal(("episode", "Pilot", "Severance · S1 E1"), (session.Kind, session.Title, session.Subtitle));
        Assert.Equal(("paused", 60_000L, 3_000_000L), (session.State, session.OffsetMs, session.DurationMs));
        Assert.Equal(("/Items/show/Images/Primary", "/Items/show/Images/Backdrop"), (session.Image, session.Art));
    }

    [Fact]
    public async Task Libraries_AreTheMovieShowAndMusicViews_WithTheirNewest()
    {
        var jellyfin = new ScriptedJellyfin(request => request.RequestUri!.AbsolutePath == "/UserViews"
            ? Json(new
            {
                Items = new object[]
                {
                    new { Id = "films", Name = "Films", CollectionType = "movies" },
                    new { Id = "photos", Name = "Photos", CollectionType = "homevideos" },
                },
            })
            : Json(new
            {
                TotalRecordCount = 42,
                Items = new object[]
                {
                    new
                    {
                        Id = "dune", Type = "Movie", Name = "Dune", ProductionYear = 2021, CommunityRating = 8.04, OfficialRating = "PG-13",
                        DateCreated = "2026-11-30T10:00:00Z", ImageTags = new { Primary = "p" }, BackdropImageTags = new[] { "b" },
                        Genres = new[] { "Science Fiction" }, UserData = new { Played = true },
                        People = new object[] { new { Id = "p1", Name = "Zendaya", Role = "Chani", Type = "Actor", PrimaryImageTag = "x" }, new { Id = "p2", Name = "Denis", Type = "Director" } },
                    },
                },
            }));

        var library = Assert.Single(await Client(jellyfin).LibrariesAsync(Server, 24, CancellationToken.None));

        Assert.Equal(("films", "Films", "movie", 42), (library.Id, library.Title, library.Type, library.Count));
        var dune = Assert.Single(library.Recent);
        Assert.Equal(("movie", "2021", 2021, 8.0, "PG-13", true), (dune.Kind, dune.Subtitle, dune.Year, dune.Rating, dune.ContentRating, dune.Watched));
        Assert.Equal(new PlexActor("Zendaya", "Chani", "/Items/p1/Images/Primary", "p1"), Assert.Single(dune.Cast));
        Assert.Equal("/Items/dune/Images/Backdrop", dune.Art);
        Assert.All(jellyfin.Requests.Skip(1), r => Assert.Contains("userId=user-1", r.RequestUri!.Query));
    }

    [Fact]
    public async Task Commands_GoToTheSession_AndARefusalSaysTheAppTakesNoRemoteControl()
    {
        var jellyfin = new ScriptedJellyfin(request => request.RequestUri!.AbsolutePath.EndsWith("/Pause")
            ? new HttpResponseMessage(HttpStatusCode.NoContent)
            : new HttpResponseMessage(HttpStatusCode.NotFound));
        var client = Client(jellyfin);

        await client.ControlAsync(Server, "session-1", PlexCommand.Pause, CancellationToken.None);
        await Assert.ThrowsAsync<JellyfinException>(() => client.ControlAsync(Server, "session-1", PlexCommand.SkipNext, CancellationToken.None));

        Assert.Equal(["/Sessions/session-1/Playing/Pause", "/Sessions/session-1/Playing/NextTrack"], jellyfin.Requests.Select(r => r.RequestUri!.AbsolutePath));
    }

    [Fact]
    public async Task Progress_KeepsWhereToResume_AndAStopNearTheEndMarksItWatched()
    {
        var jellyfin = new ScriptedJellyfin(_ => new HttpResponseMessage(HttpStatusCode.NoContent));
        var client = Client(jellyfin);

        await client.ReportAsync(Server, "dune", "playing", 1_000, 10_000, CancellationToken.None);
        await client.ReportAsync(Server, "dune", "paused", 2_000, 10_000, CancellationToken.None);
        await client.ReportAsync(Server, "dune", "stopped", 9_500, 10_000, CancellationToken.None);

        Assert.Equal(2, jellyfin.Requests.Count);
        Assert.All(jellyfin.Requests, r => Assert.Equal("/UserItems/dune/UserData", r.RequestUri!.AbsolutePath));
        Assert.Contains("\"playbackPositionTicks\":20000000", jellyfin.Bodies[0]);
        Assert.Contains("\"played\":true", jellyfin.Bodies[1]);
    }

    [Fact]
    public async Task AStream_IsAskedForWithABitrate_AndNeverHasTheKeyInItsAddress()
    {
        var jellyfin = new ScriptedJellyfin(_ => new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent("#EXTM3U") });
        var client = Client(jellyfin);

        await client.HlsAsync(Server, "dune", JellyfinStream.Playlist, "?videoCodec=other", CancellationToken.None);
        await client.HlsAsync(Server, "dune", "hls1/main/0.ts", "?playSessionId=s", CancellationToken.None);

        var (playlist, segment) = (jellyfin.Requests[0], jellyfin.Requests[1]);
        Assert.Equal("/Videos/dune/master.m3u8", playlist.RequestUri!.AbsolutePath);
        // Without a bitrate Jellyfin makes a picture of 416 by 234.
        Assert.Contains("videoBitRate=12000000", playlist.RequestUri.Query);
        Assert.Contains("videoCodec=h264", playlist.RequestUri.Query);
        Assert.Equal("/Videos/dune/hls1/main/0.ts?playSessionId=s", segment.RequestUri!.PathAndQuery);
        Assert.All(jellyfin.Requests, r => Assert.DoesNotContain("api-key", r.RequestUri!.Query));
        Assert.All(jellyfin.Requests, r => Assert.Contains("Token=\"api-key\"", r.Headers.GetValues("Authorization").Single()));
    }

    [Theory]
    [InlineData("192.168.1.20:8096", "http://192.168.1.20:8096")]
    [InlineData("https://media.example.com/jellyfin/", "https://media.example.com/jellyfin")]
    [InlineData("  ", null)]
    [InlineData("http://x?y=1", null)]
    public void Addresses_KeepAPath(string typed, string? expected) =>
        Assert.Equal(expected, JellyfinEndpoints.NormalizeAddress(typed));
}
