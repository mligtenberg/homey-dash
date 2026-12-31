import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { t, TranslatePipe } from '@homey-dash/i18n';
import { ChosenDevice, chosenDevices, FindData, FindTileSettings, placeText, seenAt, shortId } from './find-data';

/**
 * Management's choice of the devices a Find devices tile shows (ADR-0018), out of all ESPresense tracks: a name for the ones
 * chosen, and where each is now, which tells a beacon without a name apart by carrying it around.
 */
@Component({
  selector: 'hd-find-tile-settings',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (find.houses(); as houses) {
      @if (houses.length > 1) {
        <div class="hd-field">
          <label class="hd-field__label" for="find-account">{{ 'ESPresense account' | t }}</label>
          <select id="find-account" class="hd-select" (change)="setAccount($any($event.target).value)">
            @for (house of houses; track house.accountId; let first = $first) {
              <option [value]="house.accountId" [selected]="settings().account === house.accountId || (settings().account === undefined && first)">{{ house.accountName }}</option>
            }
          </select>
        </div>
      } @else if (!houses.length) {
        <p class="hd-hint">{{ 'Set up ESPresense under Accounts to find devices.' | t }}</p>
      }
    }
    @if (rows().length) {
      <fieldset class="devices">
        <legend class="hd-field__label">{{ 'Devices' | t }}</legend>
        <p class="hd-hint">{{ 'Until you change this, the tile shows every device that has a name in ESPresense. Not sure which beacon is which? Carry one to another room and see which one follows.' | t }}</p>
        <ul>
          @for (row of rows(); track row.id) {
            <li>
              <label class="device">
                <input type="checkbox" [checked]="row.chosen" (change)="toggle(row.id)" />
                <span class="text">
                  <span class="name" data-no-translate>{{ row.name }}</span>
                  <span class="place" data-no-translate>{{ row.place }}</span>
                </span>
              </label>
              @if (row.chosen) {
                <input
                  class="hd-input"
                  autocomplete="off"
                  maxlength="40"
                  [attr.aria-label]="'Name on the tile' | t"
                  [placeholder]="'Name on the tile' | t"
                  [value]="row.own"
                  (change)="rename(row.id, $any($event.target).value)"
                />
              }
            </li>
          }
        </ul>
      </fieldset>
    }
  `,
  styles: `
    .devices { border: 0; margin: 0; padding: 0; min-width: 0; }
    ul { list-style: none; margin: var(--space-2) 0 0; padding: 0; }
    li { padding: var(--space-2) 0; border-top: 1px solid var(--line); }
    li .hd-input { width: 100%; box-sizing: border-box; margin-top: var(--space-2); }
    .device { display: flex; align-items: center; gap: var(--space-2); cursor: pointer; }
    .text { display: flex; flex-direction: column; min-width: 0; }
    .name { font-weight: 600; overflow-wrap: anywhere; }
    .place { font-size: 12px; color: var(--ink-muted); }
  `,
})
export class FindTileSettingsEditor {
  readonly settings = input.required<FindTileSettings>();
  readonly changed = output<Partial<FindTileSettings>>();

  protected readonly find = inject(FindData);
  private readonly house = computed(() => this.find.house(this.settings().account));

  private readonly chosen = computed<ChosenDevice[]>(() => {
    const house = this.house();
    return this.settings().devices ?? (house ? chosenDevices(house, undefined).map(({ id }) => ({ id })) : []);
  });

  /** Every device ESPresense tracks, those with a name first, and those chosen that it no longer knows. */
  protected readonly rows = computed(() => {
    const house = this.house();
    if (!house) return [];
    const chosen = new Map(this.chosen().map((c) => [c.id, c]));
    const known = [...house.devices].sort((a, b) => Number(!!b.name) - Number(!!a.name));
    const gone = chosenDevices(house, this.chosen().filter((c) => !house.devices.some((d) => d.id === c.id)));
    return [...known, ...gone].map((d) => ({
      id: d.id,
      name: d.name ?? shortId(d.id),
      place: !d.present && d.lastSeen ? t('Seen {time}', { time: seenAt(d.lastSeen) }) : placeText(house, d),
      chosen: chosen.has(d.id),
      own: chosen.get(d.id)?.name ?? '',
    }));
  });

  protected toggle(id: string) {
    const chosen = this.chosen();
    this.changed.emit({ devices: chosen.some((c) => c.id === id) ? chosen.filter((c) => c.id !== id) : [...chosen, { id }] });
  }

  protected rename(id: string, name: string) {
    this.changed.emit({ devices: this.chosen().map((c) => (c.id !== id ? c : name.trim() ? { id, name: name.trim() } : { id })) });
  }

  // Devices are one Companion's, so another account starts from its own named ones.
  protected setAccount(value: string) {
    const id = Number(value);
    this.changed.emit({ account: id === this.find.houses()?.[0]?.accountId ? undefined : id, devices: undefined });
  }
}
