import { computed, inject } from '@angular/core';
import { Realtime } from '@homey-dash/api-client';
import { TileView } from '../core/tile-view';
import { MEDIA_SOURCE } from './media-source';

/**
 * What the tiles of one media account share: where they come from (Plex, or Jellyfin when the tile provides it), its data,
 * the connection to ask more of it, and which account it is.
 */
export abstract class PlexTileView extends TileView {
  protected readonly source = inject(MEDIA_SOURCE);
  protected readonly plex = this.source.data;
  protected readonly realtime = inject(Realtime);

  protected readonly overview = computed(() => this.plex.overview(this.settings().account));
  /** The account's id, 0 until its overview has arrived. */
  protected readonly accountId = computed(() => this.overview()?.accountId ?? 0);

  /** A player's or library's target in this tile's source: `plex-library:7`. */
  protected target(kind: 'player' | 'library', id: string) {
    return `${this.source.prefix}-${kind}:${id}`;
  }
}
