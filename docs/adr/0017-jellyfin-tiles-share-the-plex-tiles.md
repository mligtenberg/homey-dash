# Jellyfin tiles share the Plex tiles, in Jellyfin's colours

Jellyfin comes as a second media source next to Plex ([ADR-0009](0009-plex-tiles-through-homeydash.md)), with the same three kinds: **Jellyfin now playing**, **Jellyfin recently added** and **Jellyfin library**. HomeyDash talks to the Jellyfin server for every display, as it does to Plex: it looks at what plays every 3 seconds and at the libraries every 10 minutes, pushes `Jellyfin` and `JellyfinSessions` over the realtime connection, and serves pictures, audio and video itself, so displays never talk to Jellyfin.

The backend answers in Plex's shapes (`PlexItem`, `PlexSession`, `PlexOverview`, …), so the Jellyfin kinds render the Plex kinds' components. A kind may give its component providers (`TileKind.providers`); the Jellyfin kinds provide `MEDIA_SOURCE` as `JellyfinSource`, which says where the data, pictures and hub calls come from. The tiles set `hd-jellyfin` on themselves, which swaps the `--media-*` colours from Plex's gold for Jellyfin's purple and blue.

## Considered Options

- **Jellyfin components of their own, copied from the Plex ones.** Rejected: the same templates compiled twice pushed Management over its bundle budget, and every later change to the Plex tiles would have to be made twice.
- **One media tile kind with a choice of source.** Rejected: dashboards already store the Plex kinds' ids, and a tile's target type (`plexPlayer`, `jellyfinLibrary`) decides what Management offers and what `list_targets` returns.
- **Sign in with Jellyfin's username and password (Quick Connect).** Not now: an API key from Jellyfin's dashboard is simpler to keep, can be revoked on its own, and never expires.

## Consequences

- An account is an address and an API key, checked with Jellyfin when it is added or changed. An API key belongs to no user, so HomeyDash acts as the server's first administrator: their watched marks and resume points are what the tiles show and what playing on a display updates.
- A now-playing tile's target is `jellyfin-player:any` or `jellyfin-player:<device id>`; a recently-added or library tile's is `jellyfin-library:all` or `jellyfin-library:<id>`. They go missing on the same terms as Plex's.
- The buttons go through Jellyfin's `/Sessions/{id}/Playing/…`. Players that don't take remote control refuse, and the tile says so.
- Covers play on an Apple TV as Plex's do ([ADR-0012](0012-airplay-in-dotnet.md)), albums and seasons one after the other: `MediaPlayback` is shared, and `JellyfinPlayback` says where the stream is. The Apple TV fetches it from the address the account has, with the key in it, so that address must be one the Apple TV reaches. The API fetches the first segment by that address before it sends it. Audio and subtitles can't be chosen, and there is no choice of profile. Plex's signals for rules have no Jellyfin counterpart yet.
- **Play here** is an HLS stream the server makes, through `/api/jellyfin/video/<account>/<item>/…`, played with hls.js. It was one endless mp4 at first, which Safari and iPads never start: they ask for a video in ranges, and a transcode under way has none. The endpoint only serves the stream's playlists and segments, and the key stays in a header, so the playlists don't show it. The stream always names a bitrate; without one Jellyfin makes a picture of 416 by 234.
- The picture endpoint only serves item pictures (`/Items/<id>/Images/Primary|Backdrop|Thumb`).
- `Jellyfin:Fake=true` runs against a fake Jellyfin with FakePlex's films, series and music.
