/** 短 cue 的 claim 租约定时器；只释放仍匹配 intentId 的占用。 */
import type { IntentEnvelope } from '@wbfm/shared/schemas';
import type { ScriptCueSession } from '../../intent/cue-session';

export class ClaimLeaseTimers {
  private readonly timers = new Map<ReturnType<typeof setTimeout>, string>();

  constructor(private readonly session?: ScriptCueSession) {}

  schedule(envelope?: IntentEnvelope): void {
    if (!envelope || !this.session) return;
    const lease = this.session.leaseIntent(envelope);
    const activityId = envelope.intent.activityId;
    if (!lease || !activityId) return;
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      this.session?.releaseIntent(lease.intentId);
    }, lease.ttlMs);
    this.timers.set(timer, activityId);
  }

  clearActivity(activityId?: string): void {
    if (!activityId) return;
    for (const [timer, owner] of this.timers) {
      if (owner !== activityId) continue;
      clearTimeout(timer);
      this.timers.delete(timer);
    }
  }
}
