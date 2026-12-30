using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace HomeyDash.Api.Tests.Voice;

public class VoiceTriggerApiTests(ApiFactory factory) : IClassFixture<ApiFactory>
{
    private readonly HttpClient _client = factory.CreateClient();

    private async Task<JsonElement> CreateAsync(string flowId, params string[] phrases)
    {
        var response = await _client.PostAsJsonAsync("/api/voice/triggers", new { flowId, phrases });
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return await response.Content.ReadFromJsonAsync<JsonElement>();
    }

    private static string[] Phrases(JsonElement trigger) => [.. trigger.GetProperty("phrases").EnumerateArray().Select(p => p.GetString()!)];

    [Fact]
    public async Task ATrigger_IsListed_WithItsFlowsName_AndTidiedSentences()
    {
        var trigger = await CreateAsync("flow-arrive", "  ik ben   thuis ", "Ik ben thuis", "", "ik ben er");

        Assert.Equal("Coming home", trigger.GetProperty("flowName").GetString());
        Assert.Equal(["ik ben thuis", "ik ben er"], Phrases(trigger));
        var listed = await _client.GetFromJsonAsync<JsonElement>("/api/voice/triggers");
        Assert.Contains(listed.EnumerateArray(), t => t.GetProperty("id").GetString() == trigger.GetProperty("id").GetString());
    }

    [Fact]
    public async Task ATriggerForAFlowHomeyNoLongerHas_IsListedWithoutAName()
    {
        var trigger = await CreateAsync("flow-gone", "abracadabra");
        Assert.Equal(JsonValueKind.Null, trigger.GetProperty("flowName").ValueKind);
    }

    [Fact]
    public async Task ASentence_StartsOneFlowOnly()
    {
        await CreateAsync("flow-goodnight", "welterusten");

        var response = await _client.PostAsJsonAsync("/api/voice/triggers", new { flowId = "flow-arm-night", phrases = new[] { "Welterusten" } });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Contains("already starts Good night", await response.Content.ReadAsStringAsync());
    }

    [Theory]
    [InlineData("", "hallo")]
    [InlineData("flow-coffee", "")]
    public async Task ATrigger_NeedsAFlowAndASentence(string flowId, string phrase)
    {
        var response = await _client.PostAsJsonAsync("/api/voice/triggers", new { flowId, phrases = new[] { phrase } });
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task ATrigger_CanBeChanged_AndDeleted()
    {
        var trigger = await CreateAsync("flow-coffee", "koffie zetten");
        var id = trigger.GetProperty("id").GetString();

        var changed = await _client.PutAsJsonAsync($"/api/voice/triggers/{id}", new { flowId = "flow-coffee", phrases = new[] { "koffie zetten", "maak koffie" } });
        Assert.Equal(HttpStatusCode.OK, changed.StatusCode);
        Assert.Equal(["koffie zetten", "maak koffie"], Phrases(await changed.Content.ReadFromJsonAsync<JsonElement>()));

        Assert.Equal(HttpStatusCode.NoContent, (await _client.DeleteAsync($"/api/voice/triggers/{id}")).StatusCode);
        var listed = await _client.GetFromJsonAsync<JsonElement>("/api/voice/triggers");
        Assert.DoesNotContain(listed.EnumerateArray(), t => t.GetProperty("id").GetString() == id);
    }
}

public class VoiceTriggerBridgeTests
{
    [Fact]
    public async Task AFlowTrigger_StartsItsFlow_AndTheScreenHearsTheFlowsName()
    {
        var trigger = "";
        await using var voice = new FakeVoiceService(() => $$"""{"type":"result","ok":true,"action":"flow","value":{"trigger":"{{trigger}}","name":null,"phrase":"ik ben thuis"},"zones":[],"reason":null,"command_text":"ik ben thuisgekomen","commands":[]}""");
        await using var api = new VoiceApiFactory(voice.Address);
        var client = api.CreateClient();
        var created = await client.PostAsJsonAsync("/api/voice/triggers", new { flowId = "flow-arrive", phrases = new[] { "ik ben thuis" } });
        trigger = (await created.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString()!;

        var result = (await VoiceBridgeTests.SpeakAsync(api, Guid.NewGuid()))[^1];

        Assert.True(result.GetProperty("ok").GetBoolean());
        Assert.Equal("Coming home", result.GetProperty("value").GetProperty("name").GetString());
        var log = await client.GetFromJsonAsync<JsonElement>("/api/voice/log");
        var step = log[0].GetProperty("steps")[0];
        Assert.Equal(("flow-arrive", "flow", true), (step.GetProperty("device").GetString(), step.GetProperty("what").GetString(), step.GetProperty("ok").GetBoolean()));
    }

    [Fact]
    public async Task ATriggerThatIsGone_IsRefused()
    {
        await using var voice = new FakeVoiceService(() => $$"""{"type":"result","ok":true,"action":"flow","value":{"trigger":"{{Guid.NewGuid()}}","name":null,"phrase":"x"},"zones":[],"reason":null,"commands":[]}""");
        await using var api = new VoiceApiFactory(voice.Address);

        var result = (await VoiceBridgeTests.SpeakAsync(api, Guid.NewGuid()))[^1];

        Assert.False(result.GetProperty("ok").GetBoolean());
        Assert.Equal("That voice trigger is gone", result.GetProperty("reason").GetString());
    }

    [Fact]
    public async Task ATriggerForAFlowHomeyNoLongerHas_IsRefused()
    {
        var trigger = "";
        await using var voice = new FakeVoiceService(() => $$"""{"type":"result","ok":true,"action":"flow","value":{"trigger":"{{trigger}}","name":null,"phrase":"x"},"zones":[],"reason":null,"commands":[]}""");
        await using var api = new VoiceApiFactory(voice.Address);
        var created = await api.CreateClient().PostAsJsonAsync("/api/voice/triggers", new { flowId = "flow-gone", phrases = new[] { "abracadabra" } });
        trigger = (await created.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString()!;

        var result = (await VoiceBridgeTests.SpeakAsync(api, Guid.NewGuid()))[^1];

        Assert.False(result.GetProperty("ok").GetBoolean());
        Assert.Equal("Homey did not do it", result.GetProperty("reason").GetString());
    }
}
