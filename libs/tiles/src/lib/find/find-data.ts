import { inject, Injectable, signal } from '@angular/core';
import { EspresenseHouse, Realtime, stopOnDestroy, TrackedDevice } from '@homey-dash/api-client';
import { LucideBike, LucideHeadphones, LucideKeyRound, LucideLaptop, LucideSmartphone, LucideTablet, LucideTag, LucideWatch } from '@homey-dash/design-system';
import { formatTag, t } from '@homey-dash/i18n';
import type { LucideIconData } from '@lucide/angular';
import { TileSettings } from '../tile-data';

/** A device chosen for a tile, by ESPresense's id, with a name of the tile's own for one that has none or a cryptic one. */
export interface ChosenDevice {
  id: string;
  name?: string;
}

/** A Find devices tile's settings: the devices it shows, in order; absent for every device ESPresense has a name for. */
export interface FindTileSettings extends TileSettings {
  devices?: ChosenDevice[];
}

/** A device as a tile and its map show it. */
export interface FoundDevice extends TrackedDevice {
  label: string;
  icon: LucideIconData;
  /** `Kitchen`, `Near Kitchen`, `Last in Kitchen` or `Not seen`, in the language in use. */
  place: string;
}

/** What to call a device without a name: its id's end, which tells beacons of one make apart. */
export function shortId(id: string): string {
  return id.length <= 16 ? id : `…${id.slice(-12)}`;
}

const ICONS: [RegExp, LucideIconData][] = [
  [/watch|horloge/, LucideWatch],
  [/ipad|tablet/, LucideTablet],
  [/macbook|laptop|notebook/, LucideLaptop],
  [/airpods|buds|head(phone|set)|koptelefoon|oortjes/, LucideHeadphones],
  [/\bkeys?\b|sleutel/, LucideKeyRound],
  [/bike|bicycle|fiets/, LucideBike],
  [/phone|pixel|galaxy|telefoon/, LucideSmartphone],
];

/** A device's icon, told from its name or id; a tag when they say nothing. */
export function deviceIcon(label: string, id: string): LucideIconData {
  return (
    ICONS.find(([pattern]) => pattern.test(label.toLowerCase()))?.[1] ??
    ICONS.find(([pattern]) => pattern.test(id.toLowerCase()))?.[1] ??
    LucideTag
  );
}

/** Where a device is, in words. */
export function placeText(house: EspresenseHouse, device: TrackedDevice): string {
  const floor = house.floors.find((f) => f.id === device.floorId);
  const room = floor?.rooms.find((r) => r.id === device.roomId)?.name ?? floor?.name;
  if (!room) return device.present ? t('At home') : t('Not seen');
  if (!device.present) return t('Last in {room}', { room });
  return device.approximate ? t('Near {room}', { room }) : room;
}

/** `22:12`, with the day in front when it was not today. */
export function seenAt(iso: string, now = new Date()): string {
  const at = new Date(iso);
  const time = at.toLocaleTimeString(formatTag(), { hour: '2-digit', minute: '2-digit' });
  return at.toDateString() === now.toDateString() ? time : `${at.toLocaleDateString(formatTag(), { weekday: 'short', day: 'numeric', month: 'short' })} ${time}`;
}

/** The devices a tile chose, or every named one, in order; one ESPresense no longer knows stays, as not seen. */
export function chosenDevices(house: EspresenseHouse, chosen: ChosenDevice[] | undefined): FoundDevice[] {
  const list: ChosenDevice[] = chosen ?? house.devices.filter((d) => d.name).map(({ id }) => ({ id }));
  return list.map(({ id, name }) => {
    const device: TrackedDevice = house.devices.find((d) => d.id === id) ?? {
      id, name: null, present: false, approximate: false, floorId: null, roomId: null, at: null, lastSeen: null,
    };
    const label = name || device.name || shortId(id);
    return { ...device, label, icon: deviceIcon(label, id), place: placeText(house, device) };
  });
}

/**
 * Every ESPresense account's house and devices, from HomeyDash's realtime connection (ADR-0018): a snapshot on every
 * (re)connect, then `Espresense` whenever something moved.
 */
@Injectable({ providedIn: 'root' })
export class FindData {
  private readonly realtime = inject(Realtime);

  /** Oldest account first; null until the first snapshot. */
  readonly houses = signal<EspresenseHouse[] | null>(null);

  constructor() {
    stopOnDestroy(
      this.realtime.on('Espresense', (houses) => this.houses.set(houses)),
      this.realtime.whenConnected(() => this.load()),
    );
  }

  /** The house of an account, or of the oldest when none is named. */
  house(account: number | undefined): EspresenseHouse | undefined {
    const houses = this.houses() ?? [];
    return account === undefined ? houses[0] : houses.find((h) => h.accountId === account);
  }

  private async load() {
    try {
      this.houses.set(await this.realtime.espresense());
    } catch {
      // The connection dropped again; the next reconnect loads it.
    }
  }
}
