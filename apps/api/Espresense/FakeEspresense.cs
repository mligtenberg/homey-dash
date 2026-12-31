namespace HomeyDash.Api.Espresense;

/// <summary>
/// A house of two floors with a few devices, for development and tests (Espresense:Fake): two phones and a tag that are
/// placed, a bike only one receiver hears, a beacon without a name, and a tablet that is out of sight.
/// </summary>
public sealed class FakeEspresense(TimeProvider time) : IEspresense
{
    // The one account of a fake Companion.
    public static EspresenseAccount Account { get; } = new("http://fake") { Id = 1, Name = "Fake ESPresense" };

    private const string Config = """
        { "map": { "flipX": false, "flipY": true }, "floors": [
          { "id": "ground", "name": "Ground floor", "bounds": [[0, 0, 0], [8, 9, 2.6]], "rooms": [
            { "id": "living_room", "name": "Living room", "points": [[0, 0], [8, 0], [8, 4.4], [0, 4.4]] },
            { "id": "kitchen", "name": "Kitchen", "points": [[3.1, 4.5], [8, 4.5], [8, 9], [3.1, 9]] },
            { "id": "hall", "name": "Hall", "points": [[0, 4.5], [3, 4.5], [3, 7.4], [0, 7.4]] },
            { "id": "toilet", "name": "Toilet", "points": [[0, 7.5], [3, 7.5], [3, 9], [0, 9]] } ] },
          { "id": "first", "name": "First floor", "bounds": [[0, 0, 2.8], [8, 9, 5.4]], "rooms": [
            { "id": "bedroom", "name": "Bedroom", "points": [[0, 0], [4.5, 0], [4.5, 4.4], [0, 4.4]] },
            { "id": "office", "name": "Office", "points": [[4.6, 0], [8, 0], [8, 4.4], [4.6, 4.4]] },
            { "id": "landing", "name": "Landing", "points": [[0, 4.5], [8, 4.5], [8, 5.9], [0, 5.9]] },
            { "id": "bathroom", "name": "Bathroom", "points": [[0, 6], [3.4, 6], [3.4, 9], [0, 9]] },
            { "id": "kids_room", "name": "Kids' room", "points": [[3.5, 6], [8, 6], [8, 9], [3.5, 9]] } ] } ] }
        """;

    public Task<HouseSight> SightAsync(string address, CancellationToken ct)
    {
        static string Place(string floor, string room, double x, double y, int confidence, int fixes) => FormattableString.Invariant(
            $$""" "floor": { "id": "{{floor}}" }, "room": { "id": "{{room}}" }, "location": { "x": {{x}}, "y": {{y}}, "z": 1 }, "confidence": {{confidence}}, "fixes": {{fixes}} """);
        var seen = time.GetUtcNow().AddMinutes(-95).UtcDateTime.ToString("O");
        var devices = $$"""
            [ { "id": "phone:alex", "name": "Alex's phone", {{Place("ground", "living_room", 5.6, 1.8, 82, 5)}} },
              { "id": "phone:sam", "name": "Sam's phone", {{Place("first", "office", 6.4, 2.9, 77, 4)}} },
              { "id": "tag:keys", "name": "Keys", {{Place("ground", "kitchen", 6.9, 7.2, 71, 4)}} },
              { "id": "name:bike", "name": "Bike", {{Place("ground", "hall", 0.4, 6.8, 1, 1)}} },
              { "id": "iBeacon:74278bda-b644-4520-8f0c-720eaf059935-0-52171", "name": null, {{Place("first", "bedroom", 1.2, 1.1, 64, 4)}} },
              { "id": "name:tablet", "name": "Tablet", "floor": null, "room": null, "location": null, "confidence": null, "fixes": 0, "lastSeen": "{{seen}}" } ]
            """;
        return Task.FromResult(CompanionClient.Parse(Config, devices));
    }
}
