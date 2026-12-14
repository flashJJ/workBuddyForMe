/** Vrm cue 的投递记录；不把 claim 受理或 dispatch 称为播放完成。 */
import type { IntentEnvelope } from '@wbfm/shared/schemas';
import type { CueLogEntry } from '../../director';
import type { CueDeliveryLog, CueDeliveryStatus } from '../../intent/cue-delivery';

export function recordCueDelivery(args: {
  log: CueDeliveryLog;
  entry: CueLogEntry;
  envelope?: IntentEnvelope;
  status: CueDeliveryStatus;
  reason?: string;
}): void {
  const { envelope, entry, status, reason, log } = args;
  if (!envelope) return;
  log.push({
    intentId: envelope.intent.intentId,
    activityId: envelope.intent.activityId,
    sceneId: entry.sceneId,
    kind: entry.cue.kind,
    channels: [...envelope.intent.channels],
    status,
    ...(reason ? { reason } : {}),
    at: Date.now(),
  });
}

export function errorName(error: unknown): string {
  return error instanceof Error ? error.name || 'writer-error' : 'writer-error';
}
