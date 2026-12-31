namespace HomeyDash.Api.Espresense;

// The Espresense section of the configuration.
public sealed class EspresenseOptions
{
    // Runs against FakeEspresense instead of a Companion, with one account that can't be changed, for development and tests. Never a fallback.
    public bool Fake { get; set; }
}

/// <summary>
/// An ESPresense account (ADR-0018): the address of an ESPresense Companion on the home network, under a name. Companion has
/// no sign-in, so there is no key. Set up in Management and kept in the database (ADR-0007).
/// </summary>
public sealed record EspresenseAccount(string Address)
{
    public int Id { get; init; }

    public string Name { get; init; } = "ESPresense";
}

/// <summary>The ESPresense accounts set up, oldest first. A tile names one in <c>settings.account</c>, else uses the oldest.</summary>
public sealed class EspresenseAccounts
{
    private volatile IReadOnlyList<EspresenseAccount> _all = [];

    public event Action? Changed;

    public IReadOnlyList<EspresenseAccount> All => _all;

    public void Set(IEnumerable<EspresenseAccount> accounts)
    {
        _all = accounts.OrderBy(a => a.Id).ToList();
        Changed?.Invoke();
    }
}

// Metres from the house's top-left corner as the map is drawn: x to the right, y down.
public sealed record HousePoint(double X, double Y);

public sealed record HouseRoom(string Id, string Name, IReadOnlyList<HousePoint> Points);

// A floor and the part of the house it takes, so floors drawn at one scale line up. Lowest first.
public sealed record HouseFloor(string Id, string Name, double X, double Y, double Width, double Height, IReadOnlyList<HouseRoom> Rooms);

/// <summary>
/// A phone, tag or beacon Companion tracks. While <see cref="Present"/> its place is where it is now; after that the place is
/// where it was last, as far as HomeyDash has seen it since it started, and <see cref="LastSeen"/> says when (to the minute).
/// <see cref="Approximate"/> when too few receivers hear it to tell more than what it is near. Name is null for a device
/// Companion has no name for.
/// </summary>
public sealed record TrackedDevice(
    string Id, string? Name, bool Present, bool Approximate, string? FloorId, string? RoomId, HousePoint? At, DateTimeOffset? LastSeen);

// Where Companion's own coordinates are on the map: the corner that is the map's top left, and which way they run from there.
public sealed record MapOrigin(double X, double Y, bool FlipX, bool FlipY)
{
    public HousePoint At(double x, double y) => new(Math.Round(FlipX ? X - x : x - X, 2), Math.Round(FlipY ? Y - y : y - Y, 2));
}

// What a Companion says now: the house as it is drawn, and every device it tracks.
public sealed record HouseSight(IReadOnlyList<HouseFloor> Floors, IReadOnlyList<TrackedDevice> Devices, MapOrigin Origin);

/// <summary>
/// One ESPresense account's house and devices, pushed to every connection as <c>Espresense</c>. Status is <c>loading</c> until
/// Companion answered, <c>connected</c>, or <c>disconnected</c> when it can't be reached (Error says why; the last result stays).
/// </summary>
public sealed record EspresenseHouse(
    int AccountId, string AccountName, string Status, string? Error, IReadOnlyList<HouseFloor> Floors, IReadOnlyList<TrackedDevice> Devices);

// Companion couldn't answer; Message says so for people.
public sealed class EspresenseException(string message, Exception? inner = null) : Exception(message, inner);

/// <summary>Where the house and its devices come from: an ESPresense Companion, or the fake.</summary>
public interface IEspresense
{
    Task<HouseSight> SightAsync(string address, CancellationToken ct);
}
