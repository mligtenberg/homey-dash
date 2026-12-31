import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { LucideMapPinHouse } from '@homey-dash/design-system';
import { t, TranslatePipe } from '@homey-dash/i18n';
import { LucideDynamicIcon } from '@lucide/angular';
import { TileDetails } from '../core/tile-details';
import { TILE_FACE_HOST, TileFace, TileView } from '../core/tile-view';
import { chosenDevices, FindData, FindTileSettings, seenAt } from './find-data';
import { HouseModel } from './house-model';

/** How many devices each size lists; a small tile only counts them, unless it has one. */
const ROWS = { small: 0, wide: 2, full: 4, large: 6, 'full-large': 12 } as const;

/**
 * Where the home's phones, tags and beacons are, from ESPresense (ADR-0018): each with the room it is in, as many as the size
 * has room for. A press opens a model of the house with every device on it, beside a list to pick one from.
 */
@Component({
  selector: 'hd-find-tile',
  imports: [HouseModel, LucideDynamicIcon, TileDetails, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { ...TILE_FACE_HOST, class: 'hd-tile hd-find', '[class.has-rows]': 'rows().length' },
  template: `
    <svg class="hd-icon" [lucideIcon]="face().icon" aria-hidden="true" />
    <div class="hd-find__titles">
      <div class="hd-tile__name">{{ face().name | t }}</div>
      <div class="hd-tile__detail">{{ face().detail | t }}</div>
    </div>
    @if (rows().length) {
      <ul class="hd-find__rows" data-no-translate>
        @for (device of rows(); track device.id) {
          <li class="hd-find__row" [class.is-gone]="!device.present">
            <span class="hd-find__name">{{ device.label }}</span>
            <span class="hd-find__place">{{ device.place }}</span>
          </li>
        }
      </ul>
    }

    <hd-tile-details [screen]="true" [name]="face().name" [icon]="face().icon" [subtitle]="summary()" (closed)="pickedId.set(null)">
      <!-- Content is made with the tile, not when it is shown; the model is too much for a tile nobody opened. -->
      @if (details()?.isOpen()) {
        <div class="hd-find__pane">
          <hd-house-model [account]="house()?.accountId ?? null" [floors]="house()?.floors ?? []" [devices]="devices()" [pickedId]="shownId()" (picked)="pick($event)" />
          <ul class="hd-find__list" data-no-translate>
            @for (device of listed(); track device.id) {
              <li>
                <button type="button" class="hd-find__item" [class.is-gone]="!device.present" [attr.aria-pressed]="device.id === shownId()" (click)="pick(device.id)">
                  <svg [lucideIcon]="device.icon" aria-hidden="true" />
                  <span class="hd-find__item-text">
                    <span class="hd-find__name">{{ device.label }}</span>
                    <span class="hd-find__place">{{ device.where }}</span>
                  </span>
                </button>
              </li>
            }
          </ul>
        </div>
      }
    </hd-tile-details>
  `,
})
export class FindTile extends TileView<FindTileSettings> {
  private readonly find = inject(FindData);

  protected readonly house = computed(() => this.find.house(this.settings().account));

  protected readonly devices = computed(() => {
    const house = this.house();
    return house ? chosenDevices(house, this.settings().devices) : [];
  });

  /** Those in the house first, else in the chosen order; those out of sight with when they were heard last. */
  protected readonly listed = computed(() =>
    this.devices()
      .map((d) => {
        if (d.present || !d.lastSeen) return { ...d, where: d.place };
        const time = seenAt(d.lastSeen);
        // Without a last place, when it was heard is all there is to say.
        return { ...d, where: d.at ? `${d.place} · ${time}` : t('Seen {time}', { time }) };
      })
      .sort((a, b) => Number(b.present) - Number(a.present)),
  );

  protected readonly rows = computed(() => {
    const count = ROWS[this.size() as keyof typeof ROWS] ?? 0;
    return this.listed().slice(0, count);
  });

  /** The device picked in the detail view. */
  protected readonly pickedId = signal<string | null>(null);
  /** A tile of one device shows it picked at once. */
  protected readonly shownId = computed(() => (this.devices().length === 1 ? this.devices()[0].id : this.pickedId()));

  protected readonly summary = computed(() => {
    const house = this.house();
    if (house?.status === 'disconnected') return house.error ?? 'Cannot reach ESPresense Companion.';
    return t('{found} of {total} at home', { found: this.devices().filter((d) => d.present).length, total: this.devices().length });
  });

  readonly face = computed<TileFace>(() => {
    const look = { icon: LucideMapPinHouse, hue: 'neutral' as const };
    const house = this.house();
    const devices = this.devices();
    const one = devices.length === 1 ? devices[0] : null;
    const name = this.settings().label || one?.label || 'Find devices';
    if (!this.find.houses() || house?.status === 'loading') return { ...look, name, detail: '…', state: 'loading' };
    if (!house) return { ...look, name, detail: 'Set up ESPresense in Management', state: 'unavailable' };
    if (house.status === 'disconnected') {
      return { ...look, name, detail: house.error ?? 'Cannot reach ESPresense Companion.', details: devices.length > 0, state: 'unavailable' };
    }
    if (!devices.length) return { ...look, name, detail: 'Pick a device', state: 'unset' };
    return { ...look, name, detail: one ? one.place : this.summary(), details: true, state: 'ok' };
  });

  /** Picks a device, or lets go of the picked one. */
  protected pick(id: string) {
    this.pickedId.update((now) => (now === id ? null : id));
  }
}
