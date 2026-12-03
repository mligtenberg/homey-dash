import { ConfirmInline } from '@homey-dash/design-system';
import { AccountPanel } from './account-panel';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { JellyfinAccountApi } from '@homey-dash/api-client';
import { AddressKeyForm, addressKeyAccounts } from './address-key-accounts';
import { TranslatePipe } from '@homey-dash/i18n';

/**
 * The Jellyfin accounts (ADR-0017), whose films, series and music Jellyfin tiles show: each a name, the server's address and
 * an API key made in Jellyfin's dashboard. HomeyDash checks them with Jellyfin before keeping them, and uses the server as
 * its first administrator. Removing one makes its tiles show Jellyfin as not set up until they are given another account.
 */
@Component({
  selector: 'hd-jellyfin-account-panel',
  imports: [AccountPanel, ConfirmInline, NgTemplateOutlet, AddressKeyForm, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <hd-account-panel key="jellyfin" [title]="'Jellyfin' | t" [error]="error()">
      <ng-container ngProjectAs="[status]">
        @if (info(); as info) {
          @if (info.fake) {
            <span class="hd-pill hd-pill--ok hd-pill--dot">{{ 'Fake Jellyfin' | t }}</span>
          } @else if (info.accounts.length) {
            <span class="hd-pill hd-pill--ok hd-pill--dot">{{ 'Set up' | t }}</span>
          } @else {
            <span class="hd-pill hd-pill--warn hd-pill--dot">{{ 'Not set up' | t }}</span>
          }
        }
      </ng-container>
      @if (info(); as info) {
        @if (info.fake) {
          <p class="hd-muted">{{ 'HomeyDash runs against a fake Jellyfin with sample films, series and music, set in its configuration.' | t }}</p>
        } @else {
          <p class="hd-muted">
            {{ 'Jellyfin tiles show what plays and what is new on a Jellyfin server. Add an account for each server. Displays get everything through HomeyDash, so only HomeyDash needs to reach Jellyfin.' | t }}
          </p>
          @for (account of info.accounts; track account.id) {
            <div class="hd-account__item">
              @if (editing() === account.id) {
                <ng-container *ngTemplateOutlet="form; context: { $implicit: account }" />
              } @else {
                <div class="hd-account__info">
                  <strong>{{ account.name }}</strong>
                  <span class="hd-muted">{{ account.serverName ?? account.address }}{{ account.username ? ' · ' + account.username : '' }}</span>
                </div>
                <div class="hd-actions">
                  @if (removing() === account.id) {
                    <hd-confirm-inline
                      message="Its Jellyfin tiles show Jellyfin as not set up until you give them another account."
                      (confirmed)="remove(account)"
                      (cancelled)="removing.set(null)"
                    />
                  } @else {
                    <button class="hd-btn" type="button" (click)="edit(account.id)">{{ 'Edit' | t }}</button>
                    <button class="hd-btn hd-btn--danger" type="button" (click)="removing.set(account.id)">{{ 'Remove' | t }}</button>
                  }
                </div>
              }
            </div>
          }
          @if (editing() === 'new') {
            <div class="hd-account__item">
              <ng-container *ngTemplateOutlet="form; context: { $implicit: null }" />
            </div>
          } @else if (editing() === null) {
            <div class="hd-actions">
              <button class="hd-btn" [class.hd-btn--primary]="!info.accounts.length" type="button" (click)="edit('new')">
                {{ (info.accounts.length ? 'Add another Jellyfin account' : 'Set up Jellyfin') | t }}
              </button>
            </div>
          }
        }
      }
    </hd-account-panel>

    <ng-template #form let-account>
      <hd-address-key-form
        idPrefix="jellyfin"
        [account]="account"
        namePlaceholder="Such as Home or Media server"
        addressPlaceholder="192.168.1.20:8096 or https://media.example.com"
        keyHint="Make one in Jellyfin under Dashboard → API Keys. HomeyDash uses the server as its first administrator."
        addLabel="Add account"
        checkingLabel="Checking with Jellyfin…"
        [saving]="saving()"
        [errors]="errors()"
        (saved)="save(account, $event)"
        (cancelled)="edit(null)"
      />
    </ng-template>
  `,
})
export class JellyfinAccountPanel {
  private readonly accounts = addressKeyAccounts(inject(JellyfinAccountApi), 'Jellyfin');
  protected readonly info = this.accounts.info;
  /** The account whose form is open, 'new' while adding one. */
  protected readonly editing = this.accounts.editing;
  protected readonly removing = this.accounts.removing;
  protected readonly errors = this.accounts.errors;
  protected readonly error = this.accounts.error;
  protected readonly saving = this.accounts.saving;
  protected readonly edit = this.accounts.edit;
  protected readonly save = this.accounts.save;
  protected readonly remove = this.accounts.remove;
}
