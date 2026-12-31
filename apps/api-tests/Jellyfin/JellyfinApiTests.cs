using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using HomeyDash.Api.Dashboards;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.AspNetCore.Http.Connections;
using Microsoft.AspNetCore.SignalR.Client;

namespace HomeyDash.Api.Tests.Jellyfin;

// Against FakeJellyfin, which holds FakePlex's library: a movie plays on the living room TV, an episode is paused on the iPad.
public sealed class JellyfinApiTests(ApiFactory factory) : IClassFixture<ApiFactory>, IAsyncLifetime
{
    private readonly HttpClient _client = factory.CreateClient();
    private HubConnection? _hub;

    public Task InitializeAsync() => Task.CompletedTask;

    public async Task DisposeAsync()
    {
        if (_hub is not null) await _hub.DisposeAsync();
    }

    private async Task<HubConnection> ConnectAsync()
    {
        _hub = new HubConnectionBuilder()
            .WithUrl(new Uri(factory.Server.BaseAddress, "api/realtime"), options =>
            {
                options.Transports = HttpTransportType.LongPolling;
                options.HttpMessageHandlerFactory = _ => factory.Server.CreateHandler();
            })
            .Build();
        await _hub.StartAsync();
        return _hub;
    }

    private static async Task<JsonElement> LoadedSnapshotAsync(HubConnection hub)
    {
        var deadline = DateTime.UtcNow.AddSeconds(5);
        while (true)
        {
            var snapshot = await hub.InvokeAsync<JsonElement>("Jellyfin");
            if (snapshot.GetProperty("accounts")[0].GetProperty("loaded").GetBoolean() && snapshot.GetProperty("sessions").GetArrayLength() > 0)
                return snapshot;
            if (DateTime.UtcNow > deadline) throw new TimeoutException("Jellyfin did not load within 5 seconds");
            await Task.Delay(50);
        }
    }

    [Fact]
    public async Task Accounts_ListTheFake_WhichCantBeChanged()
    {
        var info = await _client.GetFromJsonAsync<JsonElement>("/api/accounts/jellyfin");

        Assert.True(info.GetProperty("fake").GetBoolean());
        Assert.Equal("Fake Jellyfin", info.GetProperty("accounts")[0].GetProperty("name").GetString());
        Assert.False(info.GetProperty("accounts")[0].TryGetProperty("apiKey", out _));
        var add = await _client.PostAsJsonAsync("/api/accounts/jellyfin", new { name = "Other", address = "1.2.3.4", apiKey = "k" });
        Assert.Equal(HttpStatusCode.Conflict, add.StatusCode);
    }

    [Fact]
    public async Task TheSnapshot_HasLibrariesAndWhatPlays_WithJellyfinsPictures()
    {
        var hub = await ConnectAsync();

        var snapshot = await LoadedSnapshotAsync(hub);

        var account = snapshot.GetProperty("accounts")[0];
        Assert.Equal("Fake Jellyfin", account.GetProperty("accountName").GetString());
        Assert.NotEqual(0, account.GetProperty("libraries").GetArrayLength());
        var playing = snapshot.GetProperty("sessions").EnumerateArray().First(s => s.GetProperty("title").GetString() == "Dune: Part Two");
        Assert.Equal("/Items/101/Images/Primary", playing.GetProperty("image").GetString());
    }

    [Fact]
    public async Task APlayerCanBePaused_ByItsDevice()
    {
        var hub = await ConnectAsync();
        var snapshot = await LoadedSnapshotAsync(hub);
        var tv = snapshot.GetProperty("sessions").EnumerateArray().First(s => s.GetProperty("playerName").GetString() == "Living room TV");

        await hub.InvokeAsync("ControlJellyfin", 1, tv.GetProperty("playerId").GetString(), "pause");
        try
        {
            var deadline = DateTime.UtcNow.AddSeconds(5);
            while ((await hub.InvokeAsync<JsonElement>("Jellyfin")).GetProperty("sessions").EnumerateArray()
                   .First(s => s.GetProperty("playerName").GetString() == "Living room TV").GetProperty("state").GetString() != "paused")
            {
                if (DateTime.UtcNow > deadline) throw new TimeoutException("The TV did not pause");
                await Task.Delay(50);
            }
        }
        finally
        {
            await hub.InvokeAsync("ControlJellyfin", 1, tv.GetProperty("playerId").GetString(), "play");
        }
    }

    [Fact]
    public async Task Images_OnlyServeItemPictures()
    {
        var poster = await _client.GetAsync("/api/jellyfin/image?path=%2FItems%2F101%2FImages%2FPrimary&w=200&h=300");
        var elsewhere = await _client.GetAsync("/api/jellyfin/image?path=%2FSystem%2FConfiguration");

        Assert.Equal(HttpStatusCode.OK, poster.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, elsewhere.StatusCode);
    }

    // Safari and iPads play HLS, and not an mp4 that can't be asked for in ranges.
    [Fact]
    public async Task AFilm_IsAnHlsStream_WhosePlaylistsNameFilesThatAreThere()
    {
        var url = "/api/jellyfin/video/1/101/master.m3u8";
        HttpResponseMessage part;
        while (true)
        {
            part = await _client.GetAsync(url);
            Assert.Equal(HttpStatusCode.OK, part.StatusCode);
            if (part.Content.Headers.ContentType!.MediaType != "application/vnd.apple.mpegurl") break;
            var next = (await part.Content.ReadAsStringAsync()).Split('\n').First(l => l.Length > 0 && !l.StartsWith('#'));
            url = new Uri(new Uri(_client.BaseAddress!, url), next).PathAndQuery;
        }

        Assert.Equal("/api/jellyfin/video/1/101/hls1/main/0.ts", url);
        Assert.Equal("video/mp2t", part.Content.Headers.ContentType!.MediaType);
    }

    [Theory]
    [InlineData("1/101/stream.mp4")]
    [InlineData("1/101/hls1/main/..%2F..%2F..%2FSystem%2FInfo")]
    [InlineData("1/999999/master.m3u8")]
    public async Task AStream_OnlyServesItsOwnFiles(string path) =>
        Assert.Equal(HttpStatusCode.NotFound, (await _client.GetAsync("/api/jellyfin/video/" + path)).StatusCode);

    [Fact]
    public async Task JellyfinTargets_AreKnown_WhileTheirLibraryAndAccountAre()
    {
        var hub = await ConnectAsync();
        var library = (await LoadedSnapshotAsync(hub)).GetProperty("accounts")[0].GetProperty("libraries")[0].GetProperty("id").GetString();
        var targets = factory.Services.GetRequiredService<TargetCatalog>();

        Assert.True(targets.Knows(TargetCatalog.JellyfinLibraryPrefix + library));
        Assert.True(targets.Knows(TargetCatalog.AnyJellyfinPlayer));
        Assert.False(targets.Knows(TargetCatalog.JellyfinLibraryPrefix + "gone"));
        Assert.False(targets.Knows(TargetCatalog.AllJellyfinLibraries, 99));
    }
}
