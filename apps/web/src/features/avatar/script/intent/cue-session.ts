/**
 * U2-1：pet 剧本 cue → 共享 performance session 的最小仲裁桥。
 * 只维护 claim/owner，不直接执行控制器；实际副作用仍由 VrmCueAdapter 顺序执行。
 */
import {
  SESSION_PRIORITY,
  speechFallbackTtlMs,
  type IntentEnvelope,
  type SessionChannel,
  type SessionIntent,
} from '@wbfm/shared/schemas';

export interface CueSessionRuntimeLike {
  submit(intent: SessionIntent, options?: { runWriter?: boolean }): {
    accepted: boolean;
    entry?: { kind: 'conflict' | 'degraded'; reason?: string };
  };
  release(owner: string): boolean;
  releaseIntent(intentId: string): boolean;
}

export interface CueSessionResult {
  accepted: boolean;
  kind?: 'conflict' | 'degraded';
  reason?: string;
}

const CHANNELS: Readonly<Record<string, SessionChannel>> = {
  body: 'body', face: 'face', subtitle: 'subtitle', gaze: 'gaze', prop: 'prop',
  scene: 'scene', scale: 'scale', 'root-local': 'root-local', camera: 'camera', audio: 'audio',
};

export interface ScriptCueSession {
  submit(envelope: IntentEnvelope): CueSessionResult;
  release(activityId: string): void;
  releaseIntent(intentId: string): void;
  /** 返回 { intentId, ttlMs }；常驻/场景级通道返回 null。 */
  leaseIntent(envelope: IntentEnvelope): { intentId: string; ttlMs: number } | null;
}

export function scriptOwner(activityId: string): string {
  return `pet-script:${activityId}`;
}

/** 与真实单实例副作用对齐：pet 的表情/字幕/道具/root 都是全局单资源。 */
export function scriptSessionIntents(envelope: IntentEnvelope): SessionIntent[] {
  const { intent } = envelope;
  const owner = scriptOwner(intent.activityId ?? intent.intentId);
  const result: SessionIntent[] = [];
  for (const sourceChannel of intent.channels) {
    const channel = CHANNELS[sourceChannel];
    if (!channel) continue;
    const base = {
      id: `${intent.intentId}:${channel}`,
      owner,
      at: intent.createdAt,
      priority: intent.priority ?? SESSION_PRIORITY.script,
      payload: { intentId: intent.intentId, activityId: intent.activityId },
    };
    if (channel === 'body') {
      result.push({ ...base, channel, regions: ['upperBody'] });
    } else if (channel === 'scene' || channel === 'scale') {
      result.push({ ...base, channel, key: `${channel}:pet` });
    } else {
      result.push({ ...base, channel, key: channel });
    }
  }
  return result;
}

export function cueLease(envelope: IntentEnvelope): { intentId: string; ttlMs: number } | null {
  const cue = envelope.intent.payload as {
    kind?: string; holdMs?: number; ms?: number; text?: string;
  };
  let ttlMs: number | null = null;
  if (cue.kind === 'expression') ttlMs = cue.holdMs === 0 ? null : (cue.holdMs ?? 2000);
  else if (cue.kind === 'line') ttlMs = cue.ms ?? 3200;
  else if (cue.kind === 'speak') {
    ttlMs = typeof cue.text === 'string' && cue.text.trim()
      ? speechFallbackTtlMs(cue.text)
      : 3200;
  }
  if (ttlMs === null) return null;
  const channel = envelope.intent.channels[0];
  if (!channel) return null;
  const suffix = channel === 'body' ? '' : `:${CHANNELS[channel] ?? channel}`;
  return { intentId: `${envelope.intent.intentId}${suffix}`, ttlMs };
}

export function createScriptCueSession(runtime: CueSessionRuntimeLike): ScriptCueSession {
  return {
    leaseIntent: cueLease,
    submit(envelope) {
      const intents = scriptSessionIntents(envelope);
      // 当前 CUE_CHANNELS 每个 cue 至多一个通道；不把这里伪装成多通道事务。
      for (const intent of intents) {
        const decision = runtime.submit(intent, { runWriter: false });
        if (!decision.accepted) {
          return {
            accepted: false,
            kind: decision.entry?.kind ?? 'conflict',
            reason: decision.entry?.reason,
          };
        }
      }
      return { accepted: true };
    },
    release(activityId) {
      runtime.release(scriptOwner(activityId));
    },
    releaseIntent(intentId) {
      runtime.releaseIntent(intentId);
    },
  };
}
