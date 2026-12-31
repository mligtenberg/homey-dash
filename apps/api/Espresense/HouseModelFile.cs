using System.Text.Json;
using Microsoft.Data.Sqlite;

namespace HomeyDash.Api.Espresense;

/// <summary>
/// What the household's own house file adds to Companion's plan (ADR-0018), on the same map as <see cref="HouseFloor"/>. Turn is
/// from which side the house is seen first, in degrees: 0 is from the bottom of the map, 180 from the top.
/// </summary>
public sealed record HouseModel(double? Turn, IReadOnlyList<ModelFloor> Floors);

public sealed record ModelFloor(
    string Id, IReadOnlyList<ModelOpening> Openings, IReadOnlyList<ModelStairs> Stairs, IReadOnlyList<ModelPiece> Furniture, IReadOnlyList<ModelArea> Areas);

// A door, french doors, a window or an open passage: the stretch of wall it takes.
public sealed record ModelOpening(string Kind, HousePoint From, HousePoint To);

// Stairs from this floor up to the next: the middle of the flight, from its foot to its top.
public sealed record ModelStairs(IReadOnlyList<HousePoint> Points, double Width);

// Faces is where its front looks, in degrees on the map: 0 up, 90 right. Size is its width and depth; null for the usual one.
public sealed record ModelPiece(string Piece, HousePoint At, double Faces, IReadOnlyList<double>? Size);

// What is around the rooms, at the level of the floor.
public sealed record ModelArea(string Kind, string? Name, IReadOnlyList<HousePoint> Points);

/// <summary>
/// Reads the house file: how the house of Companion's plan looks, written by the household and kept beside the database rather
/// than in it or in the code. Its places are in Companion's own coordinates, so they can be read off its plan. It is read
/// again each time a map opens, so a change shows without a restart.
/// </summary>
public sealed class HouseModelFile(string path)
{
    // Mirror libs/tiles/src/lib/find/house-plan.ts and furnishing.ts.
    private static readonly string[] Openings = ["door", "french", "window", "passage"];
    private static readonly string[] Areas = ["path", "garage", "garden", "terrace"];
    private static readonly string[] Pieces =
    [
        "sofa", "tv", "coffee", "dining", "bookcase", "plant", "counter", "cabinet", "fridge", "bed", "nightstand", "wardrobe", "desk", "bath", "shower",
        "sink", "toilet", "washer", "bench", "shelves", "boxes", "lounger", "bush", "tree", "car",
    ];

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        // It is written by hand.
        ReadCommentHandling = JsonCommentHandling.Skip,
        AllowTrailingCommas = true,
    };

    private sealed record FileHouse(double? Turn, List<FileFloor>? Floors);
    private sealed record FileFloor(string? Id, List<FileOpening>? Openings, List<FileStairs>? Stairs, List<FilePiece>? Furniture, List<FileArea>? Areas);
    private sealed record FileOpening(string? Kind, double[]? From, double[]? To);
    private sealed record FileStairs(double[][]? Points, double Width = .9);
    private sealed record FilePiece(string? Piece, double[]? At, double Faces = 0, double[]? Size = null);
    private sealed record FileArea(string? Kind, string? Name, double[][]? Points);

    // Beside the database, unless Espresense:HousePath says otherwise.
    public static string PathOf(IConfiguration configuration)
    {
        if (configuration["Espresense:HousePath"] is { Length: > 0 } path) return path;
        var database = new SqliteConnectionStringBuilder(configuration.GetConnectionString("HomeyDash")).DataSource;
        return Path.Combine(Path.GetDirectoryName(Path.GetFullPath(database)) ?? "", "house.json");
    }

    /// <summary>The house on the map, or null without a file. Throws an <see cref="EspresenseException"/> that says what is wrong with it.</summary>
    public async Task<HouseModel?> ReadAsync(MapOrigin map, CancellationToken ct)
    {
        try
        {
            return File.Exists(path) ? Parse(await File.ReadAllTextAsync(path, ct), map) : null;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            throw new EspresenseException($"Cannot read {path}.", e);
        }
    }

    public static HouseModel Parse(string json, MapOrigin map)
    {
        FileHouse? house;
        try
        {
            house = JsonSerializer.Deserialize<FileHouse>(json, Json);
        }
        catch (JsonException e)
        {
            throw new EspresenseException($"The house file is not right at {e.Path ?? "$"}, line {e.LineNumber + 1}.", e);
        }

        return new HouseModel(house?.Turn, (house?.Floors ?? []).Select((floor, i) =>
        {
            var where = $"floors[{i}]";
            return new ModelFloor(
                floor.Id ?? throw Wrong($"{where}.id", "is missing"),
                List(floor.Openings, $"{where}.openings", (o, at) => new ModelOpening(OneOf(o.Kind, Openings, $"{at}.kind"), At(o.From, $"{at}.from"), At(o.To, $"{at}.to"))),
                List(floor.Stairs, $"{where}.stairs", (s, at) => new ModelStairs(Line(s.Points, 2, $"{at}.points"), Positive(s.Width, $"{at}.width"))),
                List(floor.Furniture, $"{where}.furniture", (p, at) => new ModelPiece(OneOf(p.Piece, Pieces, $"{at}.piece"), At(p.At, $"{at}.at"), p.Faces, Size(p.Size, $"{at}.size"))),
                List(floor.Areas, $"{where}.areas", (a, at) => new ModelArea(OneOf(a.Kind, Areas, $"{at}.kind"), a.Name, Line(a.Points, 3, $"{at}.points"))));
        }).ToList());

        HousePoint At(double[]? point, string where) =>
            point is { Length: 2 } ? map.At(point[0], point[1]) : throw Wrong(where, "must be [x, y]");
        IReadOnlyList<HousePoint> Line(double[][]? points, int least, string where) =>
            points?.Length >= least ? points.Select((p, i) => At(p, $"{where}[{i}]")).ToList() : throw Wrong(where, $"needs at least {least} points");
    }

    private static IReadOnlyList<TTo> List<TFrom, TTo>(List<TFrom>? list, string where, Func<TFrom, string, TTo> read) =>
        (list ?? []).Select((item, i) => item is null ? throw Wrong($"{where}[{i}]", "is empty") : read(item, $"{where}[{i}]")).ToList();

    private static string OneOf(string? value, string[] known, string where) =>
        known.Contains(value) ? value! : throw Wrong(where, $"must be one of {string.Join(", ", known)}");

    private static double Positive(double value, string where) => value > 0 ? value : throw Wrong(where, "must be more than 0");

    private static IReadOnlyList<double>? Size(double[]? size, string where) =>
        size is null or { Length: 2 } && (size is null || size.All(s => s > 0)) ? size : throw Wrong(where, "must be [width, depth]");

    private static EspresenseException Wrong(string where, string what) => new($"The house file is not right: {where} {what}.");
}
