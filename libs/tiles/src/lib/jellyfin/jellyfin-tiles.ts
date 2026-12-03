import { ALL_JELLYFIN_LIBRARIES, ANY_JELLYFIN_PLAYER } from '@homey-dash/api-client';
import { TileModule } from '../tile-kind';
import { JELLYFIN_SOURCE } from '../plex/media-source';
import { LibraryTile } from '../plex/library-tile';
import { NowPlayingTile } from '../plex/now-playing-tile';
import { RecentlyAddedTile } from '../plex/recently-added-tile';

// The Jellyfin tile kinds (ADR-0017): Plex's three components, given Jellyfin as their source, which also gives them
// Jellyfin's purple and blue (`hd-jellyfin`). Mirrored for assistants in apps/api/Mcp/ManagementTools.cs.

export const JELLYFIN_TILES: TileModule = {
  name: 'Jellyfin',
  kinds: [
    {
      id: 'jellyfin-now-playing',
      label: 'Jellyfin now playing tile',
      target: 'jellyfinPlayer',
      sizes: ['small', 'wide', 'full', 'large', 'full-large'],
      defaultSettings: { target: ANY_JELLYFIN_PLAYER },
      component: NowPlayingTile,
      providers: [JELLYFIN_SOURCE],
    },
    {
      id: 'jellyfin-recent',
      label: 'Jellyfin recently added tile',
      target: 'jellyfinLibrary',
      sizes: ['small', 'wide', 'full', 'large', 'full-large'],
      defaultSettings: { target: ALL_JELLYFIN_LIBRARIES },
      component: RecentlyAddedTile,
      providers: [JELLYFIN_SOURCE],
    },
    {
      id: 'jellyfin-library',
      label: 'Jellyfin library tile',
      target: 'jellyfinLibrary',
      sizes: ['small', 'wide', 'full', 'large', 'full-large'],
      defaultSettings: { target: ALL_JELLYFIN_LIBRARIES },
      component: LibraryTile,
      providers: [JELLYFIN_SOURCE],
    },
  ],
};
