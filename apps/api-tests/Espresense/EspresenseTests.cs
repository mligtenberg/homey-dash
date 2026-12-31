using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using HomeyDash.Api.Espresense;
using Microsoft.AspNetCore.Http.Connections;
using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;

namespace HomeyDash.Api.Tests.Espresense;

public sealed class CompanionClientTests
{
    // Two floors that start at different heights on the plan, with walls of 10 cm between rooms.
    private const string Config = """
        { "mqtt": { "host": "broker", "username": "secret" }, "map": { "flipX": false, "flipY": true }, "floors": [
          { "id": "down", "name": "Down", "bounds": [[0, 4, 0], [6, 10, 3]], "rooms": [
            { "id": "kitchen", "name": "Kitchen", "points": [[0, 4], [6, 4], [6, 10], [0, 10]] } ] },
          { "id": "up", "name": "Up", "bounds": [[0, 0, 3], [6, 10, 6]], "rooms": [
            { "id": "bed", "name": "Bed", "points": [[0, 5], [2.9, 5], [2.9, 10], [0, 10]] },
            { "id": "work", "name": "Work", "points": [[3, 5], [6, 5], [6, 10], [3, 10]] } ] } ] }
        """;

    private static TrackedDevice Device(string json) => CompanionClient.Parse(Config, $"[{json}]").Devices.Single();

    [Fact]
    public void Floors_ShareOneOrigin_WithYPointingDown()
    {
        var floors = CompanionClient.Parse(Config, "[]").Floors;

        Assert.Equal((0, 0, 6, 6), (floors[0].X, floors[0].Y, floors[0].Width, floors[0].Height));
        Assert.Equal((0, 0, 6, 10), (floors[1].X, floors[1].Y, floors[1].Width, floors[1].Height));
        Assert.Equal(new HousePoint(0, 6), floors[0].Rooms[0].Points[0]);
    }

    [Fact]
    public void Flips_FollowCompanionsMap()
    {
        var floors = CompanionClient.Parse(Config.Replace("\"flipX\": false, \"flipY\": true", "\"flipX\": true, \"flipY\": false"), "[]").Floors;

        Assert.Equal(new HousePoint(6, 4), floors[0].Rooms[0].Points[0]);
    }

    [Fact]
    public void ADevice_IsWhereItIsNow()
    {
        var device = Device("""{ "id": "phone:a", "name": "Phone", "room": { "id": "bed" }, "floor": { "id": "up" }, "confidence": 80, "fixes": 5, "location": { "x": 1.04, "y": 8, "z": 4 }, "lastSeen": "2026-12-30T22:55:10.97Z" }""");

        Assert.Equal(new TrackedDevice("phone:a", "Phone", true, false, "up", "bed", new HousePoint(1, 2), null), device);
    }

    [Fact]
    public void OneReceiver_IsApproximate()
    {
        Assert.True(Device("""{ "id": "a", "room": { "id": "kitchen" }, "floor": { "id": "down" }, "confidence": 1, "fixes": 1, "location": { "x": 1, "y": 5 } }""").Approximate);
    }

    [Theory]
    [InlineData(2.97, "work")]
    [InlineData(2.92, "bed")]
    public void ADeviceInAWall_GetsTheNearestRoom(double x, string room)
    {
        var device = Device(FormattableString.Invariant($$"""{ "id": "a", "room": null, "floor": { "id": "up" }, "confidence": 77, "fixes": 5, "location": { "x": {{x}}, "y": 8 } }"""));

        Assert.Equal(room, device.RoomId);
    }

    [Theory]
    [InlineData("null")]
    [InlineData("""{ "x": "NaN", "y": "NaN", "z": 0 }""")]
    public void ADeviceOutOfSight_SaysWhenItWasSeen_ToTheMinute(string location)
    {
        var device = Device($$"""{ "id": "a", "room": null, "floor": null, "fixes": 0, "location": {{location}}, "lastSeen": "2026-12-30T21:25:05.84Z" }""");

        Assert.False(device.Present);
        Assert.Null(device.At);
        Assert.Equal(new DateTimeOffset(2026, 12, 30, 21, 25, 0, TimeSpan.Zero), device.LastSeen);
    }

    [Theory]
    [InlineData("<html></html>")]
    [InlineData("{}")]
    [InlineData("[]")]
    public void SomethingElse_IsNotACompanion(string config)
    {
        Assert.Throws<EspresenseException>(() => CompanionClient.Parse(config, "[]"));
    }

    [Fact]
    public void ADeviceOutOfSight_KeepsItsLastPlace()
    {
        Dictionary<string, TrackedDevice> places = [];
        var seen = new DateTimeOffset(2026, 12, 30, 21, 25, 0, TimeSpan.Zero);
        EspresenseWatcher.Remember(places, new("a", "Keys", true, false, "down", "kitchen", new HousePoint(1, 2), null));

        var gone = EspresenseWatcher.Remember(places, new("a", "Keys", false, false, null, null, null, seen));

        Assert.Equal(new TrackedDevice("a", "Keys", false, false, "down", "kitchen", new HousePoint(1, 2), seen), gone);
    }
}

public sealed class HouseModelFileTests
{
    // The map's top left is at (0, 10) of the plan, whose y runs up.
    private static HouseModel Parse(string floor) =>
        HouseModelFile.Parse($$"""{ "turn": 180, "floors": [ { "id": "down", {{floor}} }, ] }""", new MapOrigin(0, 10, false, true));

    [Fact]
    public void ItsPlaces_AreOnTheMap()
    {
        var floor = Parse("""
            // By hand, so with notes.
            "openings": [ { "kind": "door", "from": [1, 10], "to": [2, 10] } ],
            "stairs": [ { "points": [[5, 8], [5, 4]], "width": 1 } ],
            "furniture": [ { "piece": "sofa", "at": [2, 7], "faces": 90 } ],
            "areas": [ { "kind": "path", "points": [[0, 10], [6, 10], [6, 12]] } ]
            """).Floors.Single();

        Assert.Equal(new ModelOpening("door", new(1, 0), new(2, 0)), floor.Openings.Single());
        Assert.Equal([new HousePoint(5, 2), new HousePoint(5, 6)], floor.Stairs.Single().Points);
        Assert.Equal(new ModelPiece("sofa", new(2, 3), 90, null), floor.Furniture.Single());
        Assert.Equal(new HousePoint(6, -2), floor.Areas.Single().Points[2]);
    }

    [Theory]
    [InlineData(""" "furniture": [ { "piece": "throne", "at": [1, 1] } ] """, "floors[0].furniture[0].piece must be one of")]
    [InlineData(""" "furniture": [ { "piece": "sofa", "at": [1] } ] """, "floors[0].furniture[0].at must be [x, y]")]
    [InlineData(""" "furniture": [ { "piece": "sofa", "at": [1, 1], "size": [0, 1] } ] """, "floors[0].furniture[0].size must be")]
    [InlineData(""" "areas": [ { "kind": "path", "points": [[1, 1]] } ] """, "floors[0].areas[0].points needs at least 3")]
    [InlineData(""" "openings": 4 """, "openings, line 1")]
    public void AMistake_IsPointedOut(string floor, string problem)
    {
        Assert.Contains(problem, Assert.Throws<EspresenseException>(() => Parse(floor)).Message);
    }
}

// Against FakeEspresense's house.
public sealed class EspresenseApiTests(ApiFactory factory) : IClassFixture<ApiFactory>
{
    [Fact]
    public async Task TheHouse_ComesOverTheRealtimeConnection()
    {
        await using var hub = new HubConnectionBuilder()
            .WithUrl(new Uri(factory.Server.BaseAddress, "api/realtime"), options =>
            {
                options.Transports = HttpTransportType.LongPolling;
                options.HttpMessageHandlerFactory = _ => factory.Server.CreateHandler();
            })
            .Build();
        await hub.StartAsync();

        var deadline = DateTime.UtcNow.AddSeconds(5);
        JsonElement house;
        while ((house = (await hub.InvokeAsync<JsonElement>("Espresense"))[0]).GetProperty("status").GetString() != "connected")
        {
            if (DateTime.UtcNow > deadline) throw new TimeoutException("ESPresense did not load within 5 seconds");
            await Task.Delay(50);
        }

        Assert.Equal(2, house.GetProperty("floors").GetArrayLength());
        Assert.Equal("living_room", house.GetProperty("devices")[0].GetProperty("roomId").GetString());
    }

    [Fact]
    public async Task WithoutAHouseFile_TheHouseHasNoLookOfItsOwn()
    {
        var client = factory.CreateClient();
        var deadline = DateTime.UtcNow.AddSeconds(5);
        HttpResponseMessage answer;
        while ((answer = await client.GetAsync("/api/accounts/espresense/1/house")).StatusCode == HttpStatusCode.NotFound && DateTime.UtcNow < deadline)
            await Task.Delay(50);

        Assert.Equal(HttpStatusCode.NoContent, answer.StatusCode);
    }

    [Fact]
    public async Task TheFakeAccount_CantBeChanged()
    {
        var add = await factory.CreateClient().PostAsJsonAsync("/api/accounts/espresense", new { name = "Other", address = "1.2.3.4" });

        Assert.Equal(HttpStatusCode.Conflict, add.StatusCode);
    }
}

// The accounts themselves, kept in the database, with a Companion that answers at one address only.
public sealed class EspresenseAccountTests
{
    private sealed class OneCompanion : IEspresense
    {
        public Task<HouseSight> SightAsync(string address, CancellationToken ct) => address == "http://companion:8267"
            ? Task.FromResult(new HouseSight([], [], new MapOrigin(0, 0, false, true)))
            : throw new EspresenseException("Cannot reach ESPresense Companion.");
    }

    private sealed class Factory : ApiFactory
    {
        protected override bool FakeEspresense => false;

        protected override void ConfigureWebHost(Microsoft.AspNetCore.Hosting.IWebHostBuilder builder)
        {
            base.ConfigureWebHost(builder);
            builder.ConfigureTestServices(services => services.AddSingleton<IEspresense, OneCompanion>());
        }
    }

    [Fact]
    public async Task AnAccount_IsKeptOnceACompanionAnswers_AndCanBeRemoved()
    {
        await using var factory = new Factory();
        var client = factory.CreateClient();

        var wrong = await client.PostAsJsonAsync("/api/accounts/espresense", new { name = "Home", address = "elsewhere:1" });
        Assert.Equal(HttpStatusCode.BadRequest, wrong.StatusCode);
        Assert.Contains("Cannot reach ESPresense Companion.", await wrong.Content.ReadAsStringAsync());

        var added = await (await client.PostAsJsonAsync("/api/accounts/espresense", new { name = "Home", address = "companion:8267/" })).Content.ReadFromJsonAsync<JsonElement>();
        var account = added.GetProperty("accounts")[0];
        Assert.Equal("http://companion:8267", account.GetProperty("address").GetString());

        var removed = await (await client.DeleteAsync($"/api/accounts/espresense/{account.GetProperty("id").GetInt32()}")).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(0, removed.GetProperty("accounts").GetArrayLength());
    }
}
