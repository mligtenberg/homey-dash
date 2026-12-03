import { AccountSelect } from '../account-select';
import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { JellyfinSource, PlexSource } from '@homey-dash/tiles';
import { TranslatePipe } from '@homey-dash/i18n';

/**
 * A Plex or Jellyfin tile's target: for now playing, any player or one that played something since HomeyDash started; for recently
 * added, every library or one of them. With several Plex accounts, the account comes first; another account starts the
 * tile over at any player or every library.
 */
@Component({
  selector: 'hd-plex-target-field',
  imports: [RouterLink, AccountSelect, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (accounts().length > 1) {
      <div class="hd-field">
        <label class="hd-field__label" for="tile-account">{{ (source().name === 'Plex' ? 'Plex account' : 'Jellyfin account') | t }}</label>
        <hd-account-select selectId="tile-account" [accounts]="accounts()" [selected]="overview()?.accountId" (picked)="accountPicked.emit($event)" />
      </div>
    }
    <div class="hd-field">
      <label class="hd-field__label" for="tile-target">{{ players() ? 'Player' : 'Library' }}</label>
      <select id="tile-target" class="hd-select" (change)="picked.emit($any($event.target).value)">
        @for (option of options(); track option.target) {
          <option [value]="option.target" [selected]="option.target === value()">{{ option.label }}</option>
        }
        @if (value() && !known()) {
          <option [value]="value()" selected>{{ players() ? 'A player not seen lately' : source().name === 'Plex' ? 'Library not found in Plex' : 'Library not found in Jellyfin' }}</option>
        }
      </select>
      @if (players()) {
        <span class="hd-hint">{{ 'Players show up here once they played something.' | t }}</span>
      }
      @if (status(); as status) {
        <span class="hd-hint">{{ status }} <a routerLink="/settings/accounts">{{ 'Go to Accounts' | t }}</a></span>
      }
    </div>
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--space-4); }
    a { color: var(--brand); }
  `,
})
export class PlexTargetField {
  readonly type = input.required<'plexPlayer' | 'plexLibrary' | 'jellyfinPlayer' | 'jellyfinLibrary'>();
  readonly value = input.required<string | null>();
  /** The tile's `settings.account`; absent for the oldest. */
  readonly account = input<number>();
  readonly picked = output<string>();
  readonly accountPicked = output<number>();

  private readonly plexSource = inject(PlexSource);
  private readonly jellyfinSource = inject(JellyfinSource);
  protected readonly source = computed(() => (this.type().startsWith('jellyfin') ? this.jellyfinSource : this.plexSource));
  protected readonly players = computed(() => this.type().endsWith('Player'));
  private readonly plex = computed(() => this.source().data);

  protected readonly accounts = computed(() => this.plex().overviews() ?? []);
  protected readonly overview = computed(() => this.plex().overview(this.account()));

  protected readonly options = computed(() => {
    const overview = this.overview();
    const { prefix, anyPlayer, allLibraries } = this.source();
    return this.players()
      ? [{ target: anyPlayer, label: 'Any player' }, ...(overview?.players ?? []).map((p) => ({ target: `${prefix}-player:${p.id}`, label: p.name }))]
      : [
          { target: allLibraries, label: 'All libraries' },
          ...(overview?.libraries ?? []).map((l) => ({ target: `${prefix}-library:${l.id}`, label: l.title })),
        ];
  });

  protected readonly known = computed(() => this.options().some((o) => o.target === this.value()));

  protected readonly status = computed(() => {
    const plex = this.source().name === 'Plex';
    switch (this.plex().status(this.account())) {
      case 'notSetUp':
        return plex ? 'Plex is not set up.' : 'Jellyfin is not set up.';
      case 'choosingServer':
        return 'Choose a Plex server first.';
      case 'disconnected':
        return plex ? 'HomeyDash can’t reach Plex right now.' : 'HomeyDash can’t reach Jellyfin right now.';
      default:
        return null;
    }
  });
}
