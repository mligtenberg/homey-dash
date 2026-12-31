using System.Text.RegularExpressions;
using Microsoft.AspNetCore.WebUtilities;

namespace HomeyDash.Api.Jellyfin;

/// <summary>
/// The streams a Jellyfin server makes. Video is HLS, which Safari and an Apple TV need: neither plays the one endless mp4 a
/// server makes while it transcodes, as that can't be asked for in ranges.
/// </summary>
public static partial class JellyfinStream
{
    /// <summary>The playlist a stream starts with, which names the others and the segments relative to itself.</summary>
    public const string Playlist = "master.m3u8";

    // H.264 and stereo AAC, copying the video where it already is that. Without a bitrate the server makes a tiny picture.
    private static Dictionary<string, string?> Query(string itemId) => new()
    {
        ["mediaSourceId"] = itemId,
        ["playSessionId"] = Guid.NewGuid().ToString("N"),
        ["deviceId"] = "homeydash",
        ["videoCodec"] = "h264", ["videoBitRate"] = "12000000", ["maxWidth"] = "1920",
        ["h264-profile"] = "high,main,baseline,constrainedbaseline", ["h264-videobitdepth"] = "8", ["h264-rangetype"] = "SDR", ["h264-level"] = "51",
        ["audioCodec"] = "aac", ["audioBitRate"] = "192000", ["maxAudioChannels"] = "2", ["transcodingMaxAudioChannels"] = "2",
        ["segmentContainer"] = "ts", ["minSegments"] = "1",
    };

    /// <summary>Where a stream's playlist is on the server, without the key.</summary>
    public static string PlaylistPath(string itemId) =>
        QueryHelpers.AddQueryString($"/Videos/{Uri.EscapeDataString(itemId)}/{Playlist}", Query(itemId));

    /// <summary>
    /// A movie or episode for a receiver, which fetches it itself. The URL carries the account's key (ADR-0012), so it goes only to
    /// the receiver, never to a screen.
    /// </summary>
    public static string VideoUrl(JellyfinConnection server, string itemId) =>
        QueryHelpers.AddQueryString(server.Address + PlaylistPath(itemId), "ApiKey", server.ApiKey);

    /// <summary>A track as an mp3 for a receiver; the URL carries the key for the same reason as <see cref="VideoUrl"/>.</summary>
    public static string AudioUrl(JellyfinConnection server, string trackId) =>
        QueryHelpers.AddQueryString($"{server.Address}/Audio/{Uri.EscapeDataString(trackId)}/stream.mp3", new Dictionary<string, string?>
        {
            ["audioCodec"] = "mp3", ["audioBitRate"] = "320000", ["maxAudioChannels"] = "2", ["deviceId"] = "homeydash",
            ["playSessionId"] = Guid.NewGuid().ToString("N"), ["ApiKey"] = server.ApiKey,
        });

    /// <summary>Whether a file is one a stream is made of, so a screen can't reach the rest of the server.</summary>
    public static bool IsFile(string file) => File().IsMatch(file);

    [GeneratedRegex(@"^(master\.m3u8|main\.m3u8|hls1/main/-?\d+\.(ts|mp4))$")]
    private static partial Regex File();
}
