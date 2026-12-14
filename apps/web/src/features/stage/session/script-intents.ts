import {
  SESSION_PRIORITY,
  cameraTargetProp,
  type CameraPreset,
  type Cue,
  type PropCue,
  type SessionIntent,
  type StageSlot,
} from '@wbfm/shared/schemas';
import { PROPS, scenePlacements } from '@/features/avatar';
import type { StageMotionCue } from '../theater/stage-motion-cue';
import { resolveScriptMotion } from '../script/script-motion';
import { actorSlotStrict, type ScriptCast } from '../script/script-cast';
import type { StageScaleCueOptions } from '../script/cues/use-stage-scale-cues';

/**
 * v6.13 M2：剧本 cue → 会话意图（含写入载荷）。
 *
 * 映射会话已定义通道：body / face / subtitle / root-local / scene / prop /
 * scale / camera / audio。未知 actor/prop/scene/guest 一律带 degraded，
 * 由会话记入降级清单（fail-closed，不静默替换）。
 */

export interface BodyIntentPayload {
  slot: StageSlot;
  cue: StageMotionCue;
}

export interface FaceIntentPayload {
  slot: StageSlot;
  tag: Extract<Cue, { kind: 'expression' }>['tag'];
  intensity: 2;
}

export interface SubtitleIntentPayload {
  slot: StageSlot;
  text: string;
  seq: number;
  ttlMs: number;
  focus: boolean;
}

export interface RootMoveIntentPayload {
  slot: StageSlot;
  cue: Extract<Cue, { kind: 'move' }>;
  cast: ScriptCast;
}

export interface SceneIntentPayload {
  slot: StageSlot;
  scene: string | null;
}

export interface PropIntentPayload {
  slot: StageSlot;
  cue: PropCue;
  cast: ScriptCast;
  label: string;
}

export interface ScaleIntentPayload {
  slot: StageSlot;
  to: number;
  options: StageScaleCueOptions;
}

export interface CameraIntentPayload {
  preset: CameraPreset;
  target: StageSlot | null;
}

export interface AudioIntentPayload {
  sound: string;
  volume?: number;
}

export interface CueIntentOptions {
  /**
   * v6.17：道具镜头目标 → 当前持有/渲染席位。
   * 缺省视为不在场，镜头 cue 降级而不是静默改目标。
   */
  propSlot?: (prop: string) => StageSlot | null;
  /** U2-1：Director 已归一的 Intent ID，避免同刻同类 cue 撞 ID。 */
  intentId?: string;
  /** 台词执行上下文；缺省时只映射 actor 校验，不生成 subtitle payload。 */
  speech?: {
    text: string;
    seq: number;
    ttlMs: number;
    focus?: boolean;
  };
}

const BODY_CUES: ReadonlySet<string> = new Set(['pose', 'gesture', 'motion', 'behavior']);

/** actor 降级原因：客串单独成 guest 类，便于面板区分「演员不在表」与「客串不可用」 */
function actorReason(actor?: string): string {
  const raw = actor ?? 'unknown';
  const id = raw.replace(/^actor:/, '');
  return id.startsWith('guest:') ? id : `actor:${raw}`;
}

/** v6.14 M3：cast 构建问题（如 Live2D 客串不可渲染）→ 会话降级意图 */
export function castProblemsToIntents(
  problems: readonly string[],
  at = 0,
): SessionIntent[] {
  return problems.map((reason) => ({
    id: `cast:${reason}:${at}`,
    owner: 'script',
    channel: 'cast',
    key: 'cast',
    at,
    degraded: { reason },
  }));
}

export function cueToIntents(
  cue: Cue,
  cast: ScriptCast,
  at: number,
  owner = 'script',
  options: CueIntentOptions = {},
): SessionIntent[] {
  const base = { owner, at, id: options.intentId ?? `${owner}:${cue.kind}:${at}` };
  const actor = (cue as { actor?: string }).actor;

  if (cue.kind === 'expression') {
    const slot = actorSlotStrict(cast, actor);
    if (!slot) return [{ ...base, channel: 'face', degraded: { reason: actorReason(actor) } }];
    const payload: FaceIntentPayload = { slot, tag: cue.tag, intensity: 2 };
    return [{ ...base, channel: 'face', key: `face:${slot}`, payload }];
  }

  if (cue.kind === 'line' || cue.kind === 'speak') {
    const slot = actorSlotStrict(cast, actor);
    if (!slot) return [{ ...base, channel: 'subtitle', degraded: { reason: actorReason(actor) } }];
    if (!options.speech?.text) return [];
    const payload: SubtitleIntentPayload = {
      slot, text: options.speech.text, seq: options.speech.seq,
      ttlMs: options.speech.ttlMs, focus: options.speech.focus ?? true,
    };
    // 舞台同一时刻只保留一位说话者；showSpeech 会清空其他席位的字幕。
    return [{ ...base, channel: 'subtitle', key: 'subtitle', payload }];
  }

  if (cue.kind === 'move') {
    const slot = actorSlotStrict(cast, actor);
    if (!slot) return [{ ...base, channel: 'root-local', degraded: { reason: actorReason(actor) } }];
    // 与旧 resolveMovePosition 对齐：无 to、near 目标不在 cast 时不产生位移。
    if (!cue.to || ('near' in cue.to && !actorSlotStrict(cast, cue.to.near))) return [];
    const payload: RootMoveIntentPayload = { slot, cue, cast };
    return [{ ...base, channel: 'root-local', key: `root-local:${slot}`, payload }];
  }

  if (BODY_CUES.has(cue.kind)) {
    const slot = actorSlotStrict(cast, actor);
    if (!slot) return [{ ...base, channel: 'body', degraded: { reason: actorReason(actor) } }];
    const motion = resolveScriptMotion(cue);
    if (!motion.cue) {
      return [
        {
          ...base,
          channel: 'body',
          degraded: { reason: `${motion.degradedKind ?? 'motion'}:${motion.degraded ?? 'unknown'}` },
        },
      ];
    }
    const payload: BodyIntentPayload = { slot, cue: motion.cue };
    return [{ ...base, channel: 'body', regions: ['upperBody'], priority: SESSION_PRIORITY.script, payload }];
  }

  if (cue.kind === 'scene') {
    const slot = actorSlotStrict(cast, cue.actor);
    if (!slot) return [{ ...base, channel: 'scene', degraded: { reason: actorReason(cue.actor) } }];
    if (!scenePlacements(cue.scene, 'stage')) {
      return [{ ...base, channel: 'scene', degraded: { reason: `scene:${cue.scene}` } }];
    }
    const payload: SceneIntentPayload = { slot, scene: cue.action === 'show' ? cue.scene : null };
    return [{ ...base, channel: 'scene', key: `scene:${slot}`, payload }];
  }

  if (cue.kind === 'prop') {
    const slot = actorSlotStrict(cast, cue.actor);
    if (!slot) {
      return [{ ...base, channel: 'prop', degraded: { reason: actorReason(cue.actor) } }];
    }
    if (!PROPS[cue.prop]) {
      return [{ ...base, channel: 'prop', degraded: { reason: `prop:${cue.prop}` } }];
    }
    // give 的接收者是角色引用：未登记则降级，不静默落到默认席位
    if (cue.action === 'give' && cue.target && !actorSlotStrict(cast, cue.target)) {
      return [{ ...base, channel: 'prop', degraded: { reason: actorReason(cue.target) } }];
    }
    const payload: PropIntentPayload = { slot, cue, cast, label: `${cue.action}:${cue.prop}` };
    return [{ ...base, channel: 'prop', key: `prop:${slot}`, payload }];
  }

  if (cue.kind === 'scale') {
    const slot = actorSlotStrict(cast, cue.actor);
    if (!slot) {
      return [{ ...base, channel: 'scale', degraded: { reason: actorReason(cue.actor) } }];
    }
    const options: StageScaleCueOptions = {
      durationMs: cue.durationMs,
      ease: cue.ease,
      returnOnEnd: cue.returnOnEnd,
    };
    const payload: ScaleIntentPayload = { slot, to: cue.to, options };
    return [{ ...base, channel: 'scale', key: `scale:${slot}`, payload }];
  }

  if (cue.kind === 'camera') {
    let target: StageSlot | null = null;
    if (cue.target) {
      const prop = cameraTargetProp(cue.target);
      if (prop !== null) {
        if (!PROPS[prop]) {
          return [{ ...base, channel: 'camera', degraded: { reason: `prop:${prop}` } }];
        }
        target = options.propSlot?.(prop) ?? null;
        if (!target) {
          return [{ ...base, channel: 'camera', degraded: { reason: `prop:absent:${prop}` } }];
        }
      } else {
        target = actorSlotStrict(cast, cue.target);
        if (!target) {
          return [{ ...base, channel: 'camera', degraded: { reason: actorReason(cue.target) } }];
        }
      }
    }
    const payload: CameraIntentPayload = { preset: cue.preset, target };
    return [
      {
        ...base,
        channel: 'camera',
        key: 'camera',
        priority: SESSION_PRIORITY.script,
        payload,
      },
    ];
  }

  if (cue.kind === 'sound') {
    const payload: AudioIntentPayload = { sound: cue.sound, volume: cue.volume };
    return [{ ...base, channel: 'audio', key: 'audio', payload }];
  }

  return [];
}
