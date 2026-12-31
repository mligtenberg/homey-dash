import { ConfirmInline } from '@homey-dash/design-system';
import { AccountPanel } from './account-panel';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { EspresenseAccountApi } from '@homey-dash/api-client';
import { AddressKeyForm, addressKeyAccounts } from './address-key-accounts';
import { TranslatePipe } from '@homey-dash/i18n';

/**
 * The ESPresense accounts (ADR-0018), whose floor plan and devices Find devices tiles show: each a name and the address of an
 * ESPresense Companion, which has no sign-in. HomeyDash checks that a Companion answers there before keeping it.
 */
@Component({
  selector: 'hd-espresense-account-panel',
  imports: [AccountPanel, ConfirmInline, NgTemplateOutlet, AddressKeyForm, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <hd-account-panel key="espresense" [title]="'ESPresense' | t" [error]="error()">
      <ng-container ngProjectAs="[status]">
        @if (info(); as info) {
          @if (info.fake) {
            <span class="hd-pill hd-pill--ok hd-pill--dot">{{ 'Fake ESPresense' | t }}</span>
          } @else if (info.accounts.length) {
            <span class="hd-pill hd-pill--ok hd-pill--dot">{{ 'Set up' | t }}</span>
          } @else {
            <span class="hd-pill hd-pill--warn hd-pill--dot">{{ 'Not set up' | t }}</span>
          }
        }
      </ng-container>
      @if (info(); as info) {
        @if (info.fake) {
          <p class="hd-muted">{{ 'HomeyDash runs against a fake ESPresense with a sample house and devices, set in its configuration.' | t }}</p>
        } @else {
          <p class="hd-muted">
            {{ 'Find devices tiles show which room phones, tags and beacons are in, on the floor plan of your ESPresense Companion. Rooms and names of devices are set in Companion; displays get everything through HomeyDash.' | t }}
          </p>
          @for (account of info.accounts; track account.id) {
            <div class="hd-account__item">
              @if (editing() === account.id) {
                <ng-container *ngTemplateOutlet="form; context: { $implicit: account }" />
              } @else {
                <div class="hd-account__info">
                  <strong>{{ account.name }}</strong>
                  <span class="hd-muted">{{ account.address }}</span>
                </div>
                <div class="hd-actions">
                  @if (removing() === account.id) {
                    <hd-confirm-inline
                      message="Its Find devices tiles show ESPresense as not set up until you give them another account."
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
                {{ (info.accounts.length ? 'Add another ESPresense account' : 'Set up ESPresense') | t }}
              </button>
            </div>
          }
        }
      }
    </hd-account-panel>

    <ng-template #form let-account>
      <hd-address-key-form
        idPrefix="espresense"
        [account]="account"
        namePlaceholder="Such as Home"
        addressPlaceholder="192.168.1.20:8267"
        [withKey]="false"
        addLabel="Add account"
        checkingLabel="Checking with ESPresense…"
        [saving]="saving()"
        [errors]="errors()"
        (saved)="save(account, $event)"
        (cancelled)="edit(null)"
      />
    </ng-template>
  `,
})
export class EspresenseAccountPanel {
  private readonly accounts = addressKeyAccounts(inject(EspresenseAccountApi), 'ESPresense');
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
