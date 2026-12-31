import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';

// Mirrors apps/api/Espresense (ADR-0018).

/** Metres from the house's top-left corner as the map is drawn: x to the right, y down. */
export interface HousePoint {
  x: number;
  y: number;
}

export interface HouseRoom {
  id: string;
  name: string;
  points: HousePoint[];
}

/** A floor and the part of the house it takes, so floors drawn at one scale line up. */
export interface HouseFloor {
  id: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rooms: HouseRoom[];
}

/**
 * How the house looks, from the household's own house file beside HomeyDash's database: what Companion's plan doesn't say.
 * On the same map as the floors.
 */
export interface HouseModel {
  /** From which side it is seen first, in degrees: 0 from the bottom of the map, 180 from the top. */
  turn: number | null;
  floors: ModelFloor[];
}

export interface ModelFloor {
  /** The floor's id in Companion. */
  id: string;
  openings: ModelOpening[];
  stairs: ModelStairs[];
  furniture: ModelPiece[];
  areas: ModelArea[];
}

/** What is in a stretch of wall. */
export interface ModelOpening {
  kind: 'door' | 'french' | 'window' | 'passage';
  from: HousePoint;
  to: HousePoint;
}

/** Stairs from a floor up to the next: the middle of the flight, from its foot to its top. */
export interface ModelStairs {
  points: HousePoint[];
  width: number;
}

export interface ModelPiece {
  piece: string;
  at: HousePoint;
  /** Where its front looks, in degrees: 0 is up on the map, 90 right. */
  faces: number;
  /** Width and depth in metres; null for the usual size. */
  size: number[] | null;
}

/** What is around the rooms, at the level of the floor. */
export interface ModelArea {
  kind: 'path' | 'garage' | 'garden' | 'terrace';
  name: string | null;
  points: HousePoint[];
}

/** A phone, tag or beacon ESPresense tracks. */
export interface TrackedDevice {
  id: string;
  /** Null for a device ESPresense has no name for, such as a bare beacon. */
  name: string | null;
  /** Whether it is heard now. If not, its place is where it was last, when HomeyDash knows. */
  present: boolean;
  /** Too few receivers hear it to tell more than what it is near. */
  approximate: boolean;
  floorId: string | null;
  roomId: string | null;
  at: HousePoint | null;
  /** When it was heard last, to the minute; null while it is present. */
  lastSeen: string | null;
}

/** One ESPresense account's house and devices. `disconnected` when Companion can't be reached (the last result stays). */
export interface EspresenseHouse {
  accountId: number;
  accountName: string;
  status: 'loading' | 'connected' | 'disconnected';
  error: string | null;
  /** Lowest first. */
  floors: HouseFloor[];
  devices: TrackedDevice[];
}

/** An ESPresense account: the address of an ESPresense Companion, which has no sign-in. */
export interface EspresenseAccount {
  id: number;
  name: string;
  address: string;
}

export interface EspresenseAccounts {
  /** HomeyDash runs against a fake ESPresense, set in its configuration, whose one account can't be changed. */
  fake: boolean;
  /** Oldest first; a tile uses the first unless it names another. */
  accounts: EspresenseAccount[];
}

/** Setting up the ESPresense accounts. Every change answers with all of them. */
@Injectable({ providedIn: 'root' })
export class EspresenseAccountApi {
  private readonly http = inject(HttpClient);

  list() {
    return this.http.get<EspresenseAccounts>('/api/accounts/espresense');
  }

  /** How the account's house looks, or null when the household has no house file. */
  house(id: number) {
    return this.http.get<HouseModel | null>(`/api/accounts/espresense/${id}/house`);
  }

  /** Companion is asked for its floor plan before the account is kept. */
  add(name: string, address: string) {
    return this.http.post<EspresenseAccounts>('/api/accounts/espresense', { name, address });
  }

  update(id: number, name: string, address: string) {
    return this.http.put<EspresenseAccounts>(`/api/accounts/espresense/${id}`, { name, address });
  }

  /** Its tiles show ESPresense as not set up until they are given another account. */
  remove(id: number) {
    return this.http.delete<EspresenseAccounts>(`/api/accounts/espresense/${id}`);
  }
}
