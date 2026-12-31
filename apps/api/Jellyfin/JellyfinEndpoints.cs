using System.Text.RegularExpressions;
using HomeyDash.Api.Accounts;
using HomeyDash.Api.Data;
using HomeyDash.Api.Plex;
using Microsoft.EntityFrameworkCore;

namespace HomeyDash.Api.Jellyfin;

// A Jellyfin account as Management sees it. Its key never leaves the backend.
public sealed record JellyfinAccountInfo(int Id, string Name, string Address, string? Username, string? ServerName);

// Fake: the configuration runs HomeyDash against FakeJellyfin, whose one account can't be changed. Oldest first.
public sealed record JellyfinAccountsInfo(bool Fake, IReadOnlyList<JellyfinAccountInfo> Accounts);

public static partial class JellyfinEndpoints
{
    // ApiKey may be left out to keep the current key, such as when only the name changes.
    public sealed record JellyfinAccountChange(string? Name, string? Address, string? ApiKey);

    public static IServiceCollection AddJellyfin(this IServiceCollection services, IConfiguration configuration)
    {
        var options = configuration.GetSection("Jellyfin").Get<JellyfinOptions>() ?? new JellyfinOptions();
        services.AddSingleton(options);
        services.AddSingleton<JellyfinAccounts>();
        if (options.Fake)
        {
            services.AddSingleton<IJellyfin, FakeJellyfin>();
        }
        else
        {
            services.AddHttpClient(JellyfinClient.HttpClientName);
            services.AddSingleton<IJellyfin, JellyfinClient>();
        }
        services.AddSingleton<JellyfinTimeline>();
        services.AddSingleton<JellyfinWatcher>();
        services.AddHostedService(s => s.GetRequiredService<JellyfinWatcher>());
        return services;
    }

    // Reads the accounts kept in the database, before the watcher starts.
    public static void LoadJellyfin(this IServiceProvider services)
    {
        services.GetRequiredService<JellyfinAccounts>().Set(services.GetRequiredService<JellyfinOptions>().Fake
            ? [FakeJellyfin.Account]
            : services.GetRequiredService<HomeyDashDbContext>().JellyfinAccounts.AsNoTracking().ToList());
    }

    public static void MapJellyfin(this RouteGroupBuilder api)
    {
        var group = api.MapGroup("/accounts/jellyfin");

        group.MapGet("/", (JellyfinOptions options, JellyfinAccounts accounts) => Info(options, accounts));

        // Checks the address and key with Jellyfin before keeping them.
        group.MapPost("/", async (JellyfinAccountChange body, JellyfinOptions options, JellyfinAccounts accounts, IJellyfin jellyfin,
            HomeyDashDbContext db, CancellationToken ct) =>
        {
            if (options.Fake) return FakeProblem();
            var (account, problem) = await CheckAsync(body, null, accounts, jellyfin, ct);
            if (account is null) return problem!;
            db.JellyfinAccounts.Add(account);
            await db.SaveChangesAsync(ct);
            accounts.Set(await db.JellyfinAccounts.AsNoTracking().ToListAsync(ct));
            return Info(options, accounts);
        });

        group.MapPut("/{id:int}", async (int id, JellyfinAccountChange body, JellyfinOptions options, JellyfinAccounts accounts,
            IJellyfin jellyfin, HomeyDashDbContext db, CancellationToken ct) =>
        {
            if (options.Fake) return FakeProblem();
            if (await db.JellyfinAccounts.FindAsync([id], ct) is not { } stored) return Results.NotFound();
            var (account, problem) = await CheckAsync(body, stored, accounts, jellyfin, ct);
            if (account is null) return problem!;
            db.Entry(stored).State = EntityState.Detached;
            db.JellyfinAccounts.Update(account);
            await db.SaveChangesAsync(ct);
            accounts.Set(await db.JellyfinAccounts.AsNoTracking().ToListAsync(ct));
            return Info(options, accounts);
        });

        // Its Jellyfin tiles show Jellyfin as not set up until they are given another account.
        group.MapDelete("/{id:int}", async (int id, JellyfinOptions options, JellyfinAccounts accounts, HomeyDashDbContext db, CancellationToken ct) =>
        {
            if (options.Fake) return FakeProblem();
            if (await db.JellyfinAccounts.FindAsync([id], ct) is not { } account) return Results.NotFound();
            db.JellyfinAccounts.Remove(account);
            await db.SaveChangesAsync(ct);
            accounts.Set(await db.JellyfinAccounts.AsNoTracking().ToListAsync(ct));
            return Info(options, accounts);
        });

        // Posters, artwork and people's pictures, scaled by the account's server. Only item pictures, so this can't reach the rest of it.
        api.MapGet("/jellyfin/image", async (string? path, int? w, int? h, int? account, JellyfinAccounts accounts, IJellyfin jellyfin,
            HttpContext http, CancellationToken ct) =>
        {
            if (path is null || !ImagePath().IsMatch(path)) return Results.NotFound();
            if (accounts.For(account) is not { } found) return NotSetUp();
            try
            {
                var image = await jellyfin.ImageAsync(found.Connection, path, Math.Clamp(w ?? 400, 32, 1920), Math.Clamp(h ?? 600, 32, 1920), ct);
                if (image is not { } picture) return Results.NotFound();
                http.Response.Headers.CacheControl = "public, max-age=86400";
                return Results.Stream(picture.Content, picture.ContentType);
            }
            catch (JellyfinException e)
            {
                return Results.Problem(e.Message, statusCode: StatusCodes.Status502BadGateway);
            }
        });

        // A track's file, or a show's theme (theme=true), for a screen to play; the screen never has the server's address or key.
        api.MapGet("/jellyfin/audio", async (string? item, bool? theme, int? account, JellyfinAccounts accounts, IJellyfin jellyfin,
            HttpContext http, CancellationToken ct) =>
        {
            if (item is null || !ItemId().IsMatch(item)) return Results.NotFound();
            if (accounts.For(account) is not { } found) return NotSetUp();
            try
            {
                var range = http.Request.Headers.Range.ToString() is { Length: > 0 } r ? r : null;
                if (await jellyfin.AudioAsync(found.Connection, item, theme == true, range, ct) is not { } audio) return Results.NotFound();
                await WriteAsync(http, audio, ct);
                return Results.Empty;
            }
            catch (JellyfinException e)
            {
                return Results.Problem(e.Message, statusCode: StatusCodes.Status502BadGateway);
            }
        });

        // A movie or episode as the HLS stream a screen plays, made by the account's server: master.m3u8, and the playlist and segments it
        // names. They are named relative to it, so they come through here too, and the screen never has the server's address or key.
        api.MapGet("/jellyfin/video/{account:int}/{item}/{**file}", async (int account, string item, string file, JellyfinAccounts accounts,
            IJellyfin jellyfin, HttpContext http, CancellationToken ct) =>
        {
            if (!ItemId().IsMatch(item) || !JellyfinStream.IsFile(file)) return Results.NotFound();
            if (accounts.Find(account) is not { } found) return NotSetUp();
            try
            {
                if (await jellyfin.HlsAsync(found.Connection, item, file, http.Request.QueryString.Value ?? "", ct) is not { } part) return Results.NotFound();
                // A playlist is of one stream the server is making, so it is never kept.
                http.Response.Headers.CacheControl = "no-store";
                return Results.Stream(part.Content, part.ContentType);
            }
            catch (JellyfinException e)
            {
                return Results.Problem(e.Message, statusCode: StatusCodes.Status502BadGateway);
            }
        });
    }

    // Accepts what people type, such as 192.168.1.20:8096 or https://media.example.com/jellyfin, as http://…, keeping a path.
    public static string? NormalizeAddress(string? address)
    {
        if (string.IsNullOrWhiteSpace(address)) return null;
        address = address.Trim();
        if (!address.Contains("://")) address = "http://" + address;
        return Uri.TryCreate(address, UriKind.Absolute, out var uri) && uri.Scheme is "http" or "https" && uri.Host != "" && uri.Query == ""
            ? (uri.GetLeftPart(UriPartial.Authority) + uri.AbsolutePath).TrimEnd('/')
            : null;
    }

    private static async Task<(JellyfinAccount? Account, IResult? Problem)> CheckAsync(JellyfinAccountChange body, JellyfinAccount? stored,
        JellyfinAccounts accounts, IJellyfin jellyfin, CancellationToken ct)
    {
        Dictionary<string, string[]> errors = [];
        if (AccountEndpoints.ValidateName(body.Name, accounts.All.Where(a => a.Id != stored?.Id).Select(a => a.Name)) is { } nameError)
            errors["name"] = [nameError];
        var address = NormalizeAddress(body.Address);
        if (address is null) errors["address"] = ["Enter Jellyfin's address, such as 192.168.1.20:8096 or https://media.example.com."];
        var apiKey = string.IsNullOrWhiteSpace(body.ApiKey) ? stored?.ApiKey : body.ApiKey.Trim();
        if (apiKey is null) errors["apiKey"] = ["Enter an API key, made in Jellyfin's dashboard under API Keys."];
        if (errors.Count > 0) return (null, Results.ValidationProblem(errors));

        var account = (stored ?? new JellyfinAccount(address!, apiKey!)) with { Address = address!, ApiKey = apiKey!, Name = body.Name!.Trim() };
        if (account.Address == stored?.Address && account.ApiKey == stored.ApiKey) return (account, null);
        try
        {
            var server = await jellyfin.CheckAsync(account.Address, account.ApiKey, ct);
            return (account with { UserId = server.UserId, Username = server.Username, ServerName = server.ServerName }, null);
        }
        catch (JellyfinException e)
        {
            var field = e.Message.Contains("API key") ? "apiKey" : "address";
            return (null, Results.ValidationProblem(new Dictionary<string, string[]> { [field] = [e.Message] }));
        }
    }

    private static async Task WriteAsync(HttpContext http, PlexAudio media, CancellationToken ct)
    {
        using (media.Content)
        {
            http.Response.StatusCode = media.Status;
            http.Response.ContentType = media.ContentType;
            if (media.Length is { } length) http.Response.ContentLength = length;
            if (media.ContentRange is { } contentRange) http.Response.Headers.ContentRange = contentRange;
            http.Response.Headers.AcceptRanges = "bytes";
            await media.Content.CopyToAsync(http.Response.Body, ct);
        }
    }

    private static IResult Info(JellyfinOptions options, JellyfinAccounts accounts) =>
        Results.Ok(new JellyfinAccountsInfo(options.Fake,
            accounts.All.Select(a => new JellyfinAccountInfo(a.Id, a.Name, a.Address, a.Username, a.ServerName)).ToList()));

    private static IResult NotSetUp() =>
        Results.Problem("Set up Jellyfin under Accounts first.", statusCode: StatusCodes.Status409Conflict);

    private static IResult FakeProblem() =>
        Results.Problem("HomeyDash runs against a fake Jellyfin, set in its configuration.", statusCode: StatusCodes.Status409Conflict);

    // Jellyfin's ids are 32 hex digits (or with dashes); the fake's are numbers.
    [GeneratedRegex("^[0-9a-fA-F-]{1,36}$")]
    private static partial Regex ItemId();

    [GeneratedRegex("^/Items/[0-9a-fA-F-]{1,36}/Images/(Primary|Backdrop|Thumb)$")]
    private static partial Regex ImagePath();
}
