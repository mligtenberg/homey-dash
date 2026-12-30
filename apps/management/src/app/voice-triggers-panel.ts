import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { apiProblem, VoiceTriggerChange, VoiceTriggerInfo, VoiceTriggers } from '@homey-dash/api-client';
import { t, TranslatePipe } from '@homey-dash/i18n';
import { TileData } from '@homey-dash/tiles';
import { AccountPanel } from './account-panel';
import { AccountSelect } from './account-select';
import { TargetPicker } from './editor/target-picker';
import { flowTree } from './editor/target-tree';

/** The sentences of a textarea, one per line. */
function lines(text: string): string[] {
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
}

/**
 * Sentences that start a Homey flow when said to a screen. The voice service's language model (Needle) decides which
 * sentence was meant, so a sentence said a little differently still starts its flow. The built-in commands for the
 * lights, warmth and timers come first: a trigger is only looked for when none of them is recognised.
 */
@Component({
  selector: 'hd-voice-triggers-panel',
  imports: [AccountPanel, AccountSelect, TargetPicker, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <hd-account-panel key="voice-triggers" [title]="'Voice triggers' | t" [error]="error()">
      <p class="hd-muted">
        {{ 'Say one of these sentences to a screen and its flow starts. A language model works out which sentence was meant, so "ik ben thuisgekomen" still starts the flow for "ik ben thuis". The commands for lights, warmth and timers come first.' | t }}
      </p>
      @for (trigger of triggers.all(); track trigger.id) {
        <div class="trigger">
          <div class="row">
            @if (accounts(); as homeys) {
              <hd-account-select
                [accounts]="homeys"
                [selected]="trigger.account ?? homeys[0].accountId"
                [ariaLabel]="'Homey' | t"
                (picked)="save(trigger, { account: $event })"
              />
            }
            <hd-target-picker
              [pickerId]="'voice-flow-' + trigger.id"
              [tree]="flows(trigger.account)"
              [value]="trigger.flowId"
              noun="flow"
              groupNoun="Folder"
              (picked)="save(trigger, { flowId: $event })"
            />
            <button class="hd-btn" type="button" (click)="remove(trigger)">{{ 'Delete' | t }}</button>
          </div>
          <textarea
            class="hd-input"
            rows="2"
            [attr.aria-label]="'Sentences, one per line' | t"
            [value]="trigger.phrases.join('\\n')"
            (change)="save(trigger, { phrases: lines($any($event.target).value) })"
          ></textarea>
        </div>
      }

      <div class="trigger">
        <strong>{{ 'New voice trigger' | t }}</strong>
        <div class="row">
          @if (accounts(); as homeys) {
            <hd-account-select
              [accounts]="homeys"
              [selected]="draftAccount() ?? homeys[0].accountId"
              [ariaLabel]="'Homey' | t"
              (picked)="draftAccount.set($event); draftFlow.set(null)"
            />
          }
          <hd-target-picker
            pickerId="voice-flow-new"
            [tree]="flows(draftAccount())"
            [value]="draftFlow()"
            noun="flow"
            groupNoun="Folder"
            (picked)="draftFlow.set($event)"
          />
        </div>
        <textarea
          #sentences
          class="hd-input"
          rows="2"
          [attr.aria-label]="'Sentences, one per line' | t"
          [placeholder]="'ik ben thuis' + '\\n' + 'ik ben er weer'"
          (input)="draftText.set(sentences.value)"
        ></textarea>
        <div class="hd-actions">
          <button class="hd-btn hd-btn--primary" type="button" [disabled]="!draftFlow() || !lines(draftText()).length || busy()" (click)="add(sentences)">
            {{ 'Add' | t }}
          </button>
        </div>
      </div>
    </hd-account-panel>
  `,
  styles: `
    .trigger { display: flex; flex-direction: column; gap: var(--space-2); padding-top: var(--space-4); border-top: 1px solid var(--line); }
    .row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
    .row hd-target-picker { flex: 1; min-width: 12rem; }
    textarea { resize: vertical; font: inherit; }
  `,
})
export class VoiceTriggersPanel {
  protected readonly triggers = inject(VoiceTriggers);
  private readonly data = inject(TileData);
  protected readonly error = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly draftAccount = signal<number | null>(null);
  protected readonly draftFlow = signal<string | null>(null);
  protected readonly draftText = signal('');
  protected readonly lines = lines;

  /** Every Homey, to pick a trigger's from once there is more than one. */
  protected readonly accounts = computed(() => {
    const homeys = this.data.homeys() ?? [];
    return homeys.length > 1 ? homeys : null;
  });

  constructor() {
    this.triggers.refresh();
  }

  protected flows(account: number | null) {
    return flowTree(this.data.homey(account ?? undefined));
  }

  protected save(trigger: VoiceTriggerInfo, change: Partial<VoiceTriggerChange>) {
    const next: VoiceTriggerChange = { account: trigger.account, flowId: trigger.flowId, phrases: trigger.phrases, ...change };
    // A flow of another Homey has to be picked again before it is saved.
    const account = change.account;
    if (account !== undefined && account !== trigger.account && change.flowId === undefined) {
      this.triggers.all.update((all) => all.map((t) => (t.id === trigger.id ? { ...t, account } : t)));
      return;
    }
    this.error.set(null);
    this.triggers.update(trigger.id, next).subscribe({
      next: (saved) => this.triggers.all.update((all) => all.map((t) => (t.id === saved.id ? saved : t))),
      error: (e) => {
        this.error.set(apiProblem(e, t('Could not save that voice trigger.')));
        this.triggers.refresh();
      },
    });
  }

  protected add(sentences: HTMLTextAreaElement) {
    const flowId = this.draftFlow();
    if (!flowId) return;
    this.busy.set(true);
    this.error.set(null);
    this.triggers.create({ account: this.draftAccount(), flowId, phrases: lines(this.draftText()) }).subscribe({
      next: (created) => {
        this.busy.set(false);
        this.triggers.all.update((all) => [...all, created]);
        this.draftFlow.set(null);
        this.draftText.set('');
        sentences.value = '';
      },
      error: (e) => {
        this.busy.set(false);
        this.error.set(apiProblem(e, t('Could not add that voice trigger.')));
      },
    });
  }

  protected remove(trigger: VoiceTriggerInfo) {
    if (!confirm(t('Delete this voice trigger? Its flow stays in Homey.'))) return;
    this.triggers.remove(trigger.id).subscribe({
      next: () => this.triggers.all.update((all) => all.filter((t) => t.id !== trigger.id)),
      error: () => this.error.set(t('Could not delete that voice trigger.')),
    });
  }
}
