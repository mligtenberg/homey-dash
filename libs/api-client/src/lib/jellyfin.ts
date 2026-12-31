import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { PlexLibrary, PlexPlayer } from './plex';

// Mirrors apps/api/Jellyfin. Jellyfin's libraries, items and sessions come in Plex's shapes (ADR-0017).

/** A now-playing tile's target that follows whatever plays on Jellyfin. */
export const ANY_JELLYFIN_PLAYER = 'jellyfin-player:any';
/** A recently-added or library tile's target that shows every Jellyfin library. */
export const ALL_JELLYFIN_LIBRARIES = 'jellyfin-library:all';

export function jellyfinPlayerTarget(player: Pick<PlexPlayer, 'id'>) {
  return `jellyfin-player:${player.id}`;
}

export function jellyfinLibraryTarget(library: Pick<PlexLibrary, 'id'>) {
  return `jellyfin-library:${library.id}`;
}

/** A picture from a Jellyfin account's server, scaled by it to fill `width` × `height`. */
export function jellyfinImageUrl(accountId: number, path: string, width: number, height: number) {
  return `/api/jellyfin/image?account=${accountId}&path=${encodeURIComponent(path)}&w=${Math.round(width)}&h=${Math.round(height)}`;
}

/** A track's own file, or a show's theme song (`theme`), from a Jellyfin account's server through HomeyDash. */
export function jellyfinAudioUrl(accountId: number, itemId: string, theme = false) {
  return `/api/jellyfin/audio?account=${accountId}&item=${encodeURIComponent(itemId)}${theme ? '&theme=true' : ''}`;
}

/** The playlist of a movie or episode as an HLS stream, made by a Jellyfin account's server through HomeyDash. */
export function jellyfinVideoUrl(accountId: number, itemId: string) {
  return `/api/jellyfin/video/${accountId}/${encodeURIComponent(itemId)}/master.m3u8`;
}

/** A Jellyfin account: a server's address and an API key, used as the server's first administrator. The key never leaves HomeyDash. */
export interface JellyfinAccount {
  id: number;
  name: string;
  address: string;
  /** The user HomeyDash uses the server as: what is watched and resumed is theirs. */
  username: string | null;
  serverName: string | null;
}

export interface JellyfinAccounts {
  /** HomeyDash runs against a fake Jellyfin, set in its configuration, whose one account can't be changed. */
  fake: boolean;
  /** Oldest first; a Jellyfin tile shows the first unless its settings name another. */
  accounts: JellyfinAccount[];
}

/** Setting up the Jellyfin accounts. Every change answers with all of them. */
@Injectable({ providedIn: 'root' })
export class JellyfinAccountApi {
  private readonly http = inject(HttpClient);

  list() {
    return this.http.get<JellyfinAccounts>('/api/accounts/jellyfin');
  }

  /** Checked with Jellyfin before it is kept. */
  add(name: string, address: string, apiKey: string) {
    return this.http.post<JellyfinAccounts>('/api/accounts/jellyfin', { name, address, apiKey });
  }

  /** A new address or key is checked with Jellyfin first. Leave `apiKey` empty to keep the current key. */
  update(id: number, name: string, address: string, apiKey: string) {
    return this.http.put<JellyfinAccounts>(`/api/accounts/jellyfin/${id}`, { name, address, apiKey: apiKey || null });
  }

  /** Its Jellyfin tiles show Jellyfin as not set up until they are given another account. */
  remove(id: number) {
    return this.http.delete<JellyfinAccounts>(`/api/accounts/jellyfin/${id}`);
  }
}
