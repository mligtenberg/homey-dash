import { inject, Injectable, InjectionToken } from '@angular/core';
import {
  ALL_JELLYFIN_LIBRARIES,
  ALL_PLEX_LIBRARIES,
  ANY_JELLYFIN_PLAYER,
  ANY_PLEX_PLAYER,
  jellyfinAudioUrl,
  jellyfinImageUrl,
  jellyfinVideoUrl,
  PlexActor,
  PlexCommand,
  PlexItem,
  PlexPage,
  PlexPerson,
  plexAudioUrl,
  plexImageUrl,
  plexVideoUrl,
  Realtime,
} from '@homey-dash/api-client';
import { JellyfinData, MediaData, PlexData } from './plex-data';

/**
 * Where a media tile's films, series, music and players come from: Plex (ADR-0009) or Jellyfin (ADR-0017). Both answer in
 * Plex's shapes, so the now-playing, recently-added and library tiles show either; a Jellyfin tile provides `MEDIA_SOURCE`
 * as `JellyfinSource`, and only differs in its colours and in what Jellyfin can't do (profiles, choosing tracks on AirPlay).
 */
export interface MediaSource {
  readonly name: 'Plex' | 'Jellyfin';
  /** What its targets start with: `plex` for `plex-player:…` and `plex-library:…`. */
  readonly prefix: 'plex' | 'jellyfin';
  readonly data: MediaData;
  readonly anyPlayer: string;
  readonly allLibraries: string;
  /** Whether whose profile it is can be chosen. */
  readonly profiles: boolean;
  /** What a now-playing tile says when a player refused a button. */
  readonly refused: string;
  imageUrl(accountId: number, path: string, width: number, height: number): string;
  audioUrl(accountId: number, itemId: string, theme?: boolean): string;
  videoUrl(accountId: number, itemId: string): string;
  search(accountId: number, query: string, libraryId: string | null): Promise<PlexItem[]>;
  libraryItems(accountId: number, libraryId: string, start: number, size: number): Promise<PlexPage>;
  children(accountId: number, itemId: string): Promise<PlexItem[]>;
  cast(accountId: number, itemId: string): Promise<PlexActor[]>;
  person(accountId: number, actor: PlexActor): Promise<PlexPerson>;
  control(accountId: number, playerId: string, command: PlexCommand): Promise<void>;
  progress(accountId: number, itemId: string, state: 'playing' | 'paused' | 'stopped', timeMs: number, durationMs: number): Promise<void>;
  /** Plays a movie, episode, track or album on an Apple TV; fails with the reason. */
  playOnAirPlay(accountId: number, itemId: string, deviceId: string): Promise<void>;
  /** Plays an album from one of its tracks, or a season from one of its episodes; the ones after it follow. */
  playAlbumOnAirPlay(accountId: number, albumId: string, trackId: string | null, deviceId: string): Promise<void>;
}

@Injectable({ providedIn: 'root' })
export class PlexSource implements MediaSource {
  private readonly realtime = inject(Realtime);
  readonly name = 'Plex';
  readonly prefix = 'plex';
  readonly data = inject(PlexData);
  readonly anyPlayer = ANY_PLEX_PLAYER;
  readonly allLibraries = ALL_PLEX_LIBRARIES;
  readonly profiles = true;
  readonly refused = "The player didn't take it. Turn on Advertise as player in its Plex settings.";
  readonly imageUrl = plexImageUrl;
  readonly audioUrl = plexAudioUrl;
  readonly videoUrl = plexVideoUrl;
  search = (a: number, q: string, l: string | null) => this.realtime.searchPlex(a, q, l);
  libraryItems = (a: number, l: string, s: number, n: number) => this.realtime.plexLibraryItems(a, l, s, n);
  children = (a: number, i: string) => this.realtime.plexChildren(a, i);
  cast = (a: number, i: string) => this.realtime.plexCast(a, i);
  person = (a: number, actor: PlexActor) => this.realtime.plexPerson(a, actor);
  control = (a: number, p: string, c: PlexCommand) => this.realtime.controlPlex(a, p, c);
  progress = (a: number, i: string, s: 'playing' | 'paused' | 'stopped', t: number, d: number) => this.realtime.plexProgress(a, i, s, t, d);
  playOnAirPlay = (a: number, i: string, d: string) => this.realtime.playOnAirPlay(a, i, d);
  playAlbumOnAirPlay = (a: number, i: string, t: string | null, d: string) => this.realtime.playAlbumOnAirPlay(a, i, t, d);
}

@Injectable({ providedIn: 'root' })
export class JellyfinSource implements MediaSource {
  private readonly realtime = inject(Realtime);
  readonly name = 'Jellyfin';
  readonly prefix = 'jellyfin';
  readonly data = inject(JellyfinData);
  readonly anyPlayer = ANY_JELLYFIN_PLAYER;
  readonly allLibraries = ALL_JELLYFIN_LIBRARIES;
  readonly profiles = false;
  readonly refused = "The player didn't take it. Use a Jellyfin app that takes remote control.";
  readonly imageUrl = jellyfinImageUrl;
  readonly audioUrl = jellyfinAudioUrl;
  readonly videoUrl = jellyfinVideoUrl;
  search = (a: number, q: string, l: string | null) => this.realtime.searchJellyfin(a, q, l);
  libraryItems = (a: number, l: string, s: number, n: number) => this.realtime.jellyfinLibraryItems(a, l, s, n);
  children = (a: number, i: string) => this.realtime.jellyfinChildren(a, i);
  cast = (a: number, i: string) => this.realtime.jellyfinCast(a, i);
  person = (a: number, actor: PlexActor) => this.realtime.jellyfinPerson(a, actor);
  control = (a: number, p: string, c: PlexCommand) => this.realtime.controlJellyfin(a, p, c);
  progress = (a: number, i: string, s: 'playing' | 'paused' | 'stopped', t: number, d: number) => this.realtime.jellyfinProgress(a, i, s, t, d);
  playOnAirPlay = (a: number, i: string, d: string) => this.realtime.playJellyfinOnAirPlay(a, i, d);
  playAlbumOnAirPlay = (a: number, i: string, t: string | null, d: string) => this.realtime.playJellyfinAlbumOnAirPlay(a, i, t, d);
}

/** The source of the media tile that injects it: Plex, unless the tile provides another. */
export const MEDIA_SOURCE = new InjectionToken<MediaSource>('MediaSource', { factory: () => inject(PlexSource) });

/** Provides Jellyfin as a media tile's source. */
export const JELLYFIN_SOURCE = { provide: MEDIA_SOURCE, useExisting: JellyfinSource };
