import { TileModule } from '../tile-kind';
import { FindTileSettingsEditor } from './find-settings';
import { FindTile } from './find-tile';

export * from './find-data';
export * from './find-settings';
export * from './find-tile';

// The Find devices tile kind (ADR-0018). Mirrored for assistants in apps/api/Mcp/ManagementTools.cs.

export const FIND_TILES: TileModule = {
  name: 'Find devices',
  kinds: [
    {
      id: 'find-devices',
      label: 'Find devices tile',
      // Points at nothing in Homey: its devices are in settings.devices.
      target: 'none',
      // Small counts them; from wide up it lists them with their rooms. A press opens the map of the house.
      sizes: ['small', 'wide', 'full', 'large', 'full-large'],
      defaultSettings: { target: null },
      component: FindTile,
      settings: FindTileSettingsEditor,
    },
  ],
};
