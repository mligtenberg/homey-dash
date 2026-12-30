using System.Text.RegularExpressions;
using HomeyDash.Api.Data;
using HomeyDash.Api.Homey;
using Microsoft.EntityFrameworkCore;

namespace HomeyDash.Api.Voice;

/// <summary>
/// Sentences that start a Homey flow when said to a screen, set in Management. The voice service has Needle decide
/// which sentence was meant (apps/voice/flows.py), so "ik ben thuisgekomen" starts the flow of "ik ben thuis"; it does
/// so only when none of the built-in commands (lights, warmer, timers) is recognised. It answers with this trigger's
/// id and HomeyDash looks up the flow, so voice can only start a flow someone set up a trigger for.
/// </summary>
public sealed class VoiceTrigger
{
    public const int MaxCount = 100;
    public const int MaxPhrases = 10;
    public const int MaxPhraseLength = 80;

    public Guid Id { get; init; } = Guid.NewGuid();
    /// <summary>The Homey account the flow is in; none for the oldest, as with a tile.</summary>
    public int? AccountId { get; set; }
    public required string FlowId { get; set; }
    public List<string> Phrases { get; set; } = [];
    public DateTimeOffset CreatedAt { get; init; }
}

/// <summary>A voice trigger as Management and the voice service see it; no flow name when the flow is missing from Homey. Mirrored in libs/api-client/src/lib/voice-triggers.ts.</summary>
public sealed record VoiceTriggerView(Guid Id, int? Account, string FlowId, string? FlowName, IReadOnlyList<string> Phrases);

public sealed record VoiceTriggerBody(int? Account, string? FlowId, List<string>? Phrases);

public static partial class VoiceTriggerEndpoints
{
    public const string Path = "/voice/triggers";

    public static void MapVoiceTriggers(this RouteGroupBuilder api)
    {
        var triggers = api.MapGroup(Path);

        triggers.MapGet("/", async (HomeyDashDbContext db, Homeys homeys, CancellationToken ct) =>
        {
            var all = await db.VoiceTriggers.AsNoTracking().ToListAsync(ct);
            // Ordered in memory: SQLite can't order a DateTimeOffset.
            return all.OrderBy(t => t.CreatedAt).Select(t => View(t, homeys)).ToList();
        });

        triggers.MapPost("/", async (VoiceTriggerBody body, HomeyDashDbContext db, Homeys homeys, TimeProvider time, VoiceCatalogNudge nudge, CancellationToken ct) =>
        {
            if (await db.VoiceTriggers.CountAsync(ct) >= VoiceTrigger.MaxCount) return Problem("phrases", "That is enough voice triggers.");
            var trigger = new VoiceTrigger { FlowId = "", CreatedAt = time.GetUtcNow() };
            if (await ApplyAsync(trigger, body, db, homeys, ct) is { } problem) return problem;
            db.VoiceTriggers.Add(trigger);
            await db.SaveChangesAsync(ct);
            nudge.Send();
            return Results.Created($"/api{Path}/{trigger.Id}", View(trigger, homeys));
        });

        triggers.MapPut("/{id:guid}", async (Guid id, VoiceTriggerBody body, HomeyDashDbContext db, Homeys homeys, VoiceCatalogNudge nudge, CancellationToken ct) =>
        {
            if (await db.VoiceTriggers.FindAsync([id], ct) is not { } trigger) return Results.NotFound();
            if (await ApplyAsync(trigger, body, db, homeys, ct) is { } problem) return problem;
            await db.SaveChangesAsync(ct);
            nudge.Send();
            return Results.Ok(View(trigger, homeys));
        });

        triggers.MapDelete("/{id:guid}", async (Guid id, HomeyDashDbContext db, VoiceCatalogNudge nudge, CancellationToken ct) =>
        {
            if (await db.VoiceTriggers.FindAsync([id], ct) is not { } trigger) return Results.NotFound();
            db.VoiceTriggers.Remove(trigger);
            await db.SaveChangesAsync(ct);
            nudge.Send();
            return Results.NoContent();
        });
    }

    public static VoiceTriggerView View(VoiceTrigger t, Homeys homeys) =>
        new(t.Id, t.AccountId, t.FlowId, homeys.For(t.AccountId)?.State.FindFlow(t.FlowId)?.Name, t.Phrases);

    /// <summary>
    /// The sentences as they will be matched: trimmed, one space between words, each once. A sentence another trigger
    /// already has is refused, so one sentence never means two flows.
    /// </summary>
    private static async Task<IResult?> ApplyAsync(VoiceTrigger trigger, VoiceTriggerBody body, HomeyDashDbContext db, Homeys homeys, CancellationToken ct)
    {
        var flowId = body.FlowId?.Trim() ?? "";
        if (flowId.Length == 0) return Problem("flowId", "Pick a flow.");
        if (body.Account is { } account && homeys.Find(account) is null) return Problem("account", $"There is no Homey account {account}.");

        var phrases = (body.Phrases ?? [])
            .Select(p => Spaces().Replace(p, " ").Trim())
            .Where(p => p.Length > 0)
            .DistinctBy(p => p.ToLowerInvariant())
            .ToList();
        if (phrases.Count == 0) return Problem("phrases", "Add a sentence to say.");
        if (phrases.Count > VoiceTrigger.MaxPhrases) return Problem("phrases", $"A voice trigger has at most {VoiceTrigger.MaxPhrases} sentences.");
        if (phrases.FirstOrDefault(p => p.Length > VoiceTrigger.MaxPhraseLength) is { } longOne)
            return Problem("phrases", $"\"{longOne}\" is longer than {VoiceTrigger.MaxPhraseLength} characters.");

        var others = await db.VoiceTriggers.AsNoTracking().Where(t => t.Id != trigger.Id).ToListAsync(ct);
        foreach (var other in others)
            if (other.Phrases.FirstOrDefault(p => phrases.Contains(p, StringComparer.OrdinalIgnoreCase)) is { } taken)
                return Problem("phrases", $"\"{taken}\" already starts {View(other, homeys).FlowName ?? "another flow"}.");

        trigger.AccountId = body.Account;
        trigger.FlowId = flowId;
        trigger.Phrases = phrases;
        return null;
    }

    [GeneratedRegex(@"\s+")]
    private static partial Regex Spaces();

    private static IResult Problem(string field, string error) =>
        Results.ValidationProblem(new Dictionary<string, string[]> { [field] = [error] });
}

/// <summary>
/// Tells the voice service the triggers changed, so the next command already knows them; it would otherwise look again
/// within a minute. Fire and forget: without a voice service there is nobody to tell.
/// </summary>
public sealed class VoiceCatalogNudge(IConfiguration configuration, IHttpClientFactory http, ILogger<VoiceCatalogNudge> log)
{
    public void Send()
    {
        if (configuration["Voice:Address"] is not { Length: > 0 } address) return;
        _ = Task.Run(async () =>
        {
            try
            {
                using var client = http.CreateClient();
                client.Timeout = TimeSpan.FromSeconds(5);
                using var response = await client.PostAsync(new Uri(new Uri(address), "/api/catalog/refresh"), null);
            }
            catch (Exception e) when (e is HttpRequestException or TaskCanceledException or UriFormatException)
            {
                log.LogInformation("Voice service not told the triggers changed: {Message}", e.Message);
            }
        });
    }
}
