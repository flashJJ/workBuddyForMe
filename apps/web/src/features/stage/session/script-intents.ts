import { SESSION_PRIORITY, type Cue, type SessionIntent } from '@wbfm/shared/schemas';
import { scenePlacements } from '@/features/avatar';
import { actorSlot, actorSlotStrict, type ScriptCast } from '../script/script-cast';

/**
 * v6.13 M0：剧本 cue → 会话意图（只观察，不改变执行）。
 *
 * 只映射会话已定义通道：body / scene / prop / scale / camera / audio。
 * 台词与表情不进会话（v6.13 暂不治理文本通道）。
 */
export function cueToIntents(
  cue: Cue,
  cast: ScriptCast,
  at: number,
  owner = 'script',
): SessionIntent[] {
  const base = { owner, at, id: `${owner}:${cue.kind}:${at}` };

  if (cue.kind === 'pose' || cue.kind === 'gesture' || cue.kind === 'motion' || cue.kind === 'behavior' || cue.kind === 'sequence') {
    const slot = actorSlotStrict(cast, (cue as { actor?: string }).actor);
    if (!slot) {
      return [{ ...base, channel: 'body', degraded: { reason: `actor:${(cue as { actor?: string }).actor ?? 'unknown'}` } }];
    }
    return [{ ...base, channel: 'body', regions: ['upperBody'], priority: SESSION_PRIORITY.script, payload: cue.kind }];
  }

  if (cue.kind === 'scene') {
    const slot = actorSlotStrict(cast, cue.actor);
    if (!slot) return [{ ...base, channel: 'scene', degraded: { reason: `actor:${cue.actor ?? 'unknown'}` } }];
    if (!scenePlacements(cue.scene, 'stage')) {
      return [{ ...base, channel: 'scene', degraded: { reason: `scene:${cue.scene}` } }];
    }
    return [
      {
        ...base,
        channel: 'scene',
        key: `scene:${slot}`,
        payload: { scene: cue.scene, action: cue.action },
      },
    ];
  }

  if (cue.kind === 'prop') {
    const slot = actorSlot(cast, cue.actor);
    return [
      {
        ...base,
        channel: 'prop',
        key: `prop:${slot}`,
        payload: { action: cue.action, prop: cue.prop, base: cue.pair?.base },
      },
    ];
  }

  if (cue.kind === 'scale') {
    const slot = actorSlot(cast, cue.actor);
    return [{ ...base, channel: 'scale', key: `scale:${slot}`, payload: cue.to }];
  }

  if (cue.kind === 'camera') {
    return [
      {
        ...base,
        channel: 'camera',
        key: 'camera',
        priority: SESSION_PRIORITY.script,
        payload: { preset: cue.preset, target: cue.target ?? null },
      },
    ];
  }

  if (cue.kind === 'sound') {
    return [{ ...base, channel: 'audio', key: 'audio', payload: cue.sound }];
  }

  return [];
}
