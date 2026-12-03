import { inject, Injectable, signal } from '@angular/core';
import { PlexOverview, PlexSession, PlexSnapshot, Realtime, stopOnDestroy } from '@homey-dash/api-client';
import { clockTime } from '../core/device-view';

/** A session as it arrived here: progress moves on from `receivedAt`, this browser's clock, while it plays. */
export interface LivePlexSession extends PlexSession {
  receivedAt: number;
}

/** Where a session is now, in milliseconds: playing moves on from where it was, and never past its end. */
export function plexPosition(session: LivePlexSession, now: number): number {
  const moved = session.state === 'playing' ? Math.max(0, now - session.receivedAt) : 0;
  return Math.min(session.offsetMs + moved, session.durationMs || Infinity);
}

/** 1:05:09 or 4:07. */
export function plexTime(ms: number): string {
  return clockTime(ms / 1000);
}

/** What a tile says while it shows nothing, from its account's status: Plex's, or Jellyfin's (`name`). */
export function plexIdle(status: string | undefined, error: string | null | undefined, name: 'Plex' | 'Jellyfin' = 'Plex'): string {
  switch (status) {
    case 'notSetUp':
      return name === 'Plex' ? 'Plex is not set up' : 'Jellyfin is not set up';
    case 'choosingServer':
      return 'Choose a Plex server';
    case 'disconnected':
      return error ?? (name === 'Plex' ? 'Cannot reach Plex' : 'Cannot reach Jellyfin');
    case 'connected':
      return 'Nothing playing';
    default:
      return '…';
  }
}

/**
 * A media server's accounts as media tiles see them, from HomeyDash's realtime connection: each account's status, libraries
 * and players, and what plays now on any of them. A snapshot loads on every (re)connect.
 */
export abstract class MediaData {
  protected readonly realtime = inject(Realtime);

  /** Every account, oldest first; null until the first snapshot. */
  readonly overviews = signal<PlexOverview[] | null>(null);
  readonly sessions = signal<LivePlexSession[]>([]);

  constructor(
    overviews: 'Plex' | 'Jellyfin',
    sessions: 'PlexSessions' | 'JellyfinSessions',
    private readonly snapshot: (realtime: Realtime) => Promise<PlexSnapshot>,
  ) {
    stopOnDestroy(
      this.realtime.on(overviews, (all) => this.overviews.set(all)),
      this.realtime.on(sessions, (playing) => this.setSessions(playing)),
      this.realtime.whenConnected(() => this.load()),
    );
  }

  /** A tile's account (`settings.account`), or the oldest when it names none; undefined when there is no such account. */
  overview(account: number | null | undefined): PlexOverview | undefined {
    const all = this.overviews();
    return account == null ? all?.[0] : all?.find((o) => o.accountId === account);
  }

  /** The account's status for `plexIdle`: not set up when it doesn't exist, unknown before the first snapshot. */
  status(account: number | null | undefined) {
    return this.overview(account)?.status ?? (this.overviews() ? 'notSetUp' : undefined);
  }

  private setSessions(sessions: PlexSession[]) {
    const now = Date.now();
    this.sessions.set(sessions.map((session) => ({ ...session, receivedAt: now })));
  }

  private async load() {
    try {
      const snapshot = await this.snapshot(this.realtime);
      this.overviews.set(snapshot.accounts);
      this.setSessions(snapshot.sessions);
    } catch {
      // The connection dropped again; the next reconnect loads it.
    }
  }
}

/** Plex as Plex tiles see it (ADR-0009): `Plex` and `PlexSessions`. */
@Injectable({ providedIn: 'root' })
export class PlexData extends MediaData {
  constructor() {
    super('Plex', 'PlexSessions', (realtime) => realtime.plex());
  }
}

/** Jellyfin as Jellyfin tiles see it (ADR-0017): `Jellyfin` and `JellyfinSessions`, in Plex's shapes. */
@Injectable({ providedIn: 'root' })
export class JellyfinData extends MediaData {
  constructor() {
    super('Jellyfin', 'JellyfinSessions', (realtime) => realtime.jellyfin());
  }
}
