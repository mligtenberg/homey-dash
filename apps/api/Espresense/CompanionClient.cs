using System.Text.Json;
using System.Text.Json.Serialization;

namespace HomeyDash.Api.Espresense;

/// <summary>
/// Reads the floor plan and the devices from an ESPresense Companion (github.com/ESPresense/ESPresense-companion) over its
/// HTTP API. Only reads, and only takes over what the map needs: Companion's config also holds its MQTT settings. See ADR-0018.
/// </summary>
public sealed class CompanionClient(IHttpClientFactory httpFactory) : IEspresense
{
    public const string HttpClientName = "Espresense";

    // Fewer receivers than this can't place a device: Companion then puts it on the receiver that hears it best.
    private const int EnoughReceivers = 3;
    private const int EnoughConfidence = 40;
    // Rooms are drawn with their walls between them; a device placed in a wall belongs to the room it is this close to (metres).
    private const double InWall = .3;

    // Companion writes numbers that are not finite as "NaN".
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        NumberHandling = JsonNumberHandling.AllowNamedFloatingPointLiterals,
    };

    private sealed record Config(MapConfig? Map, List<FloorConfig>? Floors);
    private sealed record MapConfig(bool FlipX = false, bool FlipY = true);
    private sealed record FloorConfig(string? Id, string? Name, double[][]? Bounds, List<RoomConfig>? Rooms);
    private sealed record RoomConfig(string? Id, string? Name, double[][]? Points);
    private sealed record Device(string? Id, string? Name, Reference? Room, Reference? Floor, int? Confidence, int? Fixes, DateTime? LastSeen, Location? Location, bool IsAnchored = false);
    private sealed record Reference(string? Id);
    private sealed record Location(double X, double Y);

    public static void ConfigureHttpClient(HttpClient http) => http.Timeout = TimeSpan.FromSeconds(5);

    public async Task<HouseSight> SightAsync(string address, CancellationToken ct)
    {
        var config = GetAsync(address + "/api/state/config", ct);
        var devices = GetAsync(address + "/api/state/devices", ct);
        await Task.WhenAll(config, devices);
        return Parse(await config, await devices);
    }

    public static HouseSight Parse(string configJson, string devicesJson)
    {
        try
        {
            var config = JsonSerializer.Deserialize<Config>(configJson, Json);
            // Anything else that answers with JSON has no floors.
            if (config?.Floors is null) throw new EspresenseException("That is not an ESPresense Companion.");
            var devices = JsonSerializer.Deserialize<List<Device>>(devicesJson, Json) ?? [];
            return Draw(config, devices);
        }
        catch (JsonException e)
        {
            throw new EspresenseException("That is not an ESPresense Companion.", e);
        }
    }

    private static HouseSight Draw(Config config, List<Device> devices)
    {
        var floors = config.Floors!
            .Select(f => (
                Floor: f,
                Rooms: (f.Rooms ?? []).Select(r => (Room: r, Points: Usable(r.Points))).Where(r => r.Points.Count >= 3).ToList()))
            // A floor without a size of its own is as large as its rooms.
            .Select(f => (f.Floor, f.Rooms, Corners: Usable(f.Floor.Bounds) is { Count: >= 2 } bounds ? bounds : f.Rooms.SelectMany(r => r.Points).ToList()))
            .Where(f => f.Corners.Count > 0 && f.Corners.Max(c => c[0]) > f.Corners.Min(c => c[0]) && f.Corners.Max(c => c[1]) > f.Corners.Min(c => c[1]))
            .ToList();

        // Companion's own map puts y = 0 at the bottom unless told otherwise.
        var (flipX, flipY) = (config.Map?.FlipX ?? false, config.Map?.FlipY ?? true);
        var corners = floors.SelectMany(f => f.Corners).DefaultIfEmpty([0, 0]).ToList();
        var (minX, maxX) = (corners.Min(c => c[0]), corners.Max(c => c[0]));
        var (minY, maxY) = (corners.Min(c => c[1]), corners.Max(c => c[1]));
        var origin = new MapOrigin(flipX ? maxX : minX, flipY ? maxY : minY, flipX, flipY);
        HousePoint At(double x, double y) => origin.At(x, y);

        var drawn = floors.Select(f =>
        {
            var points = f.Corners.Select(c => At(c[0], c[1])).ToList();
            var (x, y) = (points.Min(p => p.X), points.Min(p => p.Y));
            return new HouseFloor(
                IdOf(f.Floor.Id, f.Floor.Name), f.Floor.Name ?? f.Floor.Id ?? "Floor", x, y,
                Math.Round(points.Max(p => p.X) - x, 2), Math.Round(points.Max(p => p.Y) - y, 2),
                f.Rooms.Select(r => new HouseRoom(IdOf(r.Room.Id, r.Room.Name), r.Room.Name ?? r.Room.Id ?? "", r.Points.Select(p => At(p[0], p[1])).ToList())).ToList());
        }).ToList();

        string? RoomAt(string? floorId, HousePoint at) => drawn.FirstOrDefault(f => f.Id == floorId)?.Rooms
            .Select(r => (r.Id, Distance: DistanceTo(r.Points, at)))
            .Where(r => r.Distance <= InWall)
            .OrderBy(r => r.Distance)
            .FirstOrDefault().Id;

        return new HouseSight(drawn, devices.Where(d => !string.IsNullOrEmpty(d.Id)).Select(d =>
        {
            var at = d.Location is { } l && double.IsFinite(l.X) && double.IsFinite(l.Y) ? At(l.X, l.Y) : null;
            var present = at is not null && (d.IsAnchored || d.Fixes > 0);
            return new TrackedDevice(
                d.Id!, string.IsNullOrWhiteSpace(d.Name) ? null : d.Name.Trim(), present,
                present && !d.IsAnchored && (d.Fixes < EnoughReceivers || (d.Confidence ?? 0) < EnoughConfidence),
                present ? d.Floor?.Id : null, present ? d.Room?.Id ?? RoomAt(d.Floor?.Id, at!) : null,
                // Whole decimetres: finer is noise, and would push a change to every screen at every look.
                present ? new HousePoint(Math.Round(at!.X, 1), Math.Round(at.Y, 1)) : null,
                present || d.LastSeen is not { } seen ? null : ToMinute(seen));
        }).ToList(), origin);
    }

    // From a point outside a polygon to its nearest side, in metres.
    private static double DistanceTo(IReadOnlyList<HousePoint> polygon, HousePoint at) => polygon.Select((a, i) =>
    {
        var b = polygon[(i + 1) % polygon.Count];
        var (dx, dy) = (b.X - a.X, b.Y - a.Y);
        var length = dx * dx + dy * dy;
        var along = length == 0 ? 0 : Math.Clamp(((at.X - a.X) * dx + (at.Y - a.Y) * dy) / length, 0, 1);
        return Math.Sqrt(Math.Pow(at.X - a.X - along * dx, 2) + Math.Pow(at.Y - a.Y - along * dy, 2));
    }).Min();

    private static DateTimeOffset ToMinute(DateTime seen)
    {
        var utc = seen.Kind == DateTimeKind.Unspecified ? DateTime.SpecifyKind(seen, DateTimeKind.Utc) : seen.ToUniversalTime();
        return new DateTimeOffset(utc.AddTicks(-(utc.Ticks % TimeSpan.TicksPerMinute)));
    }

    private static List<double[]> Usable(double[][]? points) =>
        (points ?? []).Where(p => p is { Length: >= 2 } && double.IsFinite(p[0]) && double.IsFinite(p[1])).ToList();

    // The id Companion itself gives a floor or room without one, near enough: its name in snake case.
    private static string IdOf(string? id, string? name) => id ?? name?.Trim().ToLowerInvariant().Replace(' ', '_') ?? "none";

    private async Task<string> GetAsync(string url, CancellationToken ct)
    {
        try
        {
            using var response = await httpFactory.CreateClient(HttpClientName).GetAsync(url, ct);
            if (!response.IsSuccessStatusCode) throw new EspresenseException($"ESPresense Companion answered {(int)response.StatusCode}.");
            return await response.Content.ReadAsStringAsync(ct);
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException && !ct.IsCancellationRequested)
        {
            throw new EspresenseException("Cannot reach ESPresense Companion.", e);
        }
    }
}
