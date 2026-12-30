import { HttpClient } from '@angular/common/http';
import { inject, Injectable, signal } from '@angular/core';

/** Sentences that start a Homey flow when said to a screen. Mirrors apps/api/Voice/VoiceTriggers.cs. */
export interface VoiceTriggerInfo {
  id: string;
  /** The Homey account the flow is in; null for the oldest. */
  account: number | null;
  flowId: string;
  /** Null when Homey no longer has the flow. */
  flowName: string | null;
  phrases: string[];
}

export interface VoiceTriggerChange {
  account: number | null;
  flowId: string;
  phrases: string[];
}

/** The voice triggers set in Management, oldest first. */
@Injectable({ providedIn: 'root' })
export class VoiceTriggers {
  private readonly http = inject(HttpClient);
  /** Empty until the first look. */
  readonly all = signal<VoiceTriggerInfo[]>([]);

  /** Looks again; a failure keeps what was known. */
  refresh() {
    this.http.get<VoiceTriggerInfo[]>('/api/voice/triggers').subscribe({ next: (all) => this.all.set(all), error: () => undefined });
  }

  create(change: VoiceTriggerChange) {
    return this.http.post<VoiceTriggerInfo>('/api/voice/triggers', change);
  }

  update(id: string, change: VoiceTriggerChange) {
    return this.http.put<VoiceTriggerInfo>(`/api/voice/triggers/${id}`, change);
  }

  remove(id: string) {
    return this.http.delete<void>(`/api/voice/triggers/${id}`);
  }
}
