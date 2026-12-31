using HomeyDash.Api.Accounts;
using HomeyDash.Api.Data;
using HomeyDash.Api.Jellyfin;
using Microsoft.EntityFrameworkCore;

namespace HomeyDash.Api.Espresense;

public static class EspresenseEndpoints
{
    public sealed record EspresenseAccountChange(string? Name, string? Address);

    // Fake: the configuration runs HomeyDash against FakeEspresense, whose one account can't be changed. Oldest first.
    public sealed record EspresenseAccountsInfo(bool Fake, IReadOnlyList<EspresenseAccount> Accounts);

    public static IServiceCollection AddEspresense(this IServiceCollection services, IConfiguration configuration)
    {
        var options = configuration.GetSection("Espresense").Get<EspresenseOptions>() ?? new EspresenseOptions();
        services.AddSingleton(options);
        services.AddSingleton<EspresenseAccounts>();
        services.AddSingleton(new HouseModelFile(HouseModelFile.PathOf(configuration)));
        if (options.Fake)
        {
            services.AddSingleton<IEspresense, FakeEspresense>();
        }
        else
        {
            services.AddHttpClient(CompanionClient.HttpClientName, CompanionClient.ConfigureHttpClient)
                // It is asked every few seconds; the factory would log four lines each time.
                .RemoveAllLoggers();
            services.AddSingleton<IEspresense, CompanionClient>();
        }
        services.AddSingleton<EspresenseWatcher>();
        services.AddHostedService(s => s.GetRequiredService<EspresenseWatcher>());
        return services;
    }

    // Reads the accounts kept in the database, before the watcher starts.
    public static void LoadEspresense(this IServiceProvider services)
    {
        services.GetRequiredService<EspresenseAccounts>().Set(services.GetRequiredService<EspresenseOptions>().Fake
            ? [FakeEspresense.Account]
            : services.GetRequiredService<HomeyDashDbContext>().EspresenseAccounts.AsNoTracking().ToList());
    }

    public static void MapEspresense(this RouteGroupBuilder api)
    {
        var group = api.MapGroup("/accounts/espresense");

        group.MapGet("/", (EspresenseOptions options, EspresenseAccounts accounts) => Info(options, accounts));

        // How the house looks, from the household's house file; nothing without one. Asked for whenever a map opens.
        group.MapGet("/{id:int}/house", async (int id, EspresenseWatcher watcher, HouseModelFile file, ILogger<HouseModelFile> logger, CancellationToken ct) =>
        {
            if (watcher.OriginOf(id) is not { } origin) return Results.NotFound();
            try
            {
                return await file.ReadAsync(origin, ct) is { } house ? Results.Ok(house) : Results.NoContent();
            }
            catch (EspresenseException e)
            {
                logger.LogWarning("{Problem}", e.Message);
                return Results.Problem(e.Message, statusCode: StatusCodes.Status422UnprocessableEntity);
            }
        });

        // Asks the Companion at the address for its floor plan before keeping it.
        group.MapPost("/", async (EspresenseAccountChange body, EspresenseOptions options, EspresenseAccounts accounts, IEspresense espresense,
            HomeyDashDbContext db, CancellationToken ct) =>
        {
            if (options.Fake) return FakeProblem();
            var (account, problem) = await CheckAsync(body, null, accounts, espresense, ct);
            if (account is null) return problem!;
            db.EspresenseAccounts.Add(account);
            return await SaveAsync(options, accounts, db, ct);
        });

        group.MapPut("/{id:int}", async (int id, EspresenseAccountChange body, EspresenseOptions options, EspresenseAccounts accounts,
            IEspresense espresense, HomeyDashDbContext db, CancellationToken ct) =>
        {
            if (options.Fake) return FakeProblem();
            if (await db.EspresenseAccounts.FindAsync([id], ct) is not { } stored) return Results.NotFound();
            var (account, problem) = await CheckAsync(body, stored, accounts, espresense, ct);
            if (account is null) return problem!;
            db.Entry(stored).State = EntityState.Detached;
            db.EspresenseAccounts.Update(account);
            return await SaveAsync(options, accounts, db, ct);
        });

        // Its tiles show ESPresense as not set up until they are given another account.
        group.MapDelete("/{id:int}", async (int id, EspresenseOptions options, EspresenseAccounts accounts, HomeyDashDbContext db, CancellationToken ct) =>
        {
            if (options.Fake) return FakeProblem();
            if (await db.EspresenseAccounts.FindAsync([id], ct) is not { } account) return Results.NotFound();
            db.EspresenseAccounts.Remove(account);
            return await SaveAsync(options, accounts, db, ct);
        });
    }

    private static async Task<IResult> SaveAsync(EspresenseOptions options, EspresenseAccounts accounts, HomeyDashDbContext db, CancellationToken ct)
    {
        await db.SaveChangesAsync(ct);
        accounts.Set(await db.EspresenseAccounts.AsNoTracking().ToListAsync(ct));
        return Info(options, accounts);
    }

    private static async Task<(EspresenseAccount? Account, IResult? Problem)> CheckAsync(EspresenseAccountChange body, EspresenseAccount? stored,
        EspresenseAccounts accounts, IEspresense espresense, CancellationToken ct)
    {
        Dictionary<string, string[]> errors = [];
        if (AccountEndpoints.ValidateName(body.Name, accounts.All.Where(a => a.Id != stored?.Id).Select(a => a.Name)) is { } nameError)
            errors["name"] = [nameError];
        var address = JellyfinEndpoints.NormalizeAddress(body.Address);
        if (address is null) errors["address"] = ["Enter ESPresense Companion's address, such as 192.168.1.20:8267."];
        if (errors.Count > 0) return (null, Results.ValidationProblem(errors));

        var account = new EspresenseAccount(address!) { Id = stored?.Id ?? 0, Name = body.Name!.Trim() };
        if (account.Address == stored?.Address) return (account, null);
        try
        {
            await espresense.SightAsync(account.Address, ct);
            return (account, null);
        }
        catch (EspresenseException e)
        {
            return (null, Results.ValidationProblem(new Dictionary<string, string[]> { ["address"] = [e.Message] }));
        }
    }

    private static IResult Info(EspresenseOptions options, EspresenseAccounts accounts) =>
        Results.Ok(new EspresenseAccountsInfo(options.Fake, accounts.All));

    private static IResult FakeProblem() =>
        Results.Problem("HomeyDash runs against a fake ESPresense, set in its configuration.", statusCode: StatusCodes.Status409Conflict);
}
