/**
 * v6.4 M4：场戏（Scene.beats）→ 桌宠表演指令序列（纯逻辑，可单测）。
 *
 * 只执行当前 actor 的 cue；不支持的 cue 记录 skipped，不静默吞掉。
 */
import {
  estimatePerformanceActionMs,
  pickPetLine,
  type Cue,
  type PetSequenceStep,
  type Scene,
} from '@wbfm/shared/schemas';
import type { MessageKey } from '@wbfm/shared/i18n';
import { PET_PERFORMANCE_SAY_MAX_CHARS } from '@wbfm/shared/schemas';

export interface PetSceneSkipped {
  kinds: string[];
  actors: string[];
}

export interface PetScenePlan {
  steps: PetSequenceStep[];
  durationMs: number;
  skipped: PetSceneSkipped;
}

export interface PetScenePlanOptions {
  /** 台词池 → 文案；缺省时 line / speak(pool) 记录跳过 */
  translate?: (key: MessageKey) => string;
  /** 测试注入；默认 Math.random */
  random?: () => number;
}

/** 单条指令动作上限（与回执 skipped 数组上限一致） */
const MAX_SKIPPED = 16;
const SAY_MAX_MS = 15_000;
const SAY_MIN_MS = 1_000;
const SUPPORTED_PROP_ACTIONS = new Set(['attach', 'detach', 'show', 'hide', 'use', 'place', 'sit', 'stand']);

type PetBehaviorTarget =
  | { kind: 'motion'; id: string }
  | { kind: 'pose'; id: string };

/**
 * 桌宠场戏的 behavior.* cue → 当前能力清单可直接执行的 motion/pose。
 * 只映射有明确对应动作/姿势的行为；face-away/lifted/land 等状态型行为保持 skipped。
 */
export const PET_BEHAVIOR_CAPABILITY_MAP: Readonly<Record<string, PetBehaviorTarget>> = {
  'behavior.bow': { kind: 'motion', id: 'motion.bow' },
  'behavior.yawn': { kind: 'motion', id: 'motion.yawn' },
  'behavior.hug': { kind: 'motion', id: 'motion.hug' },
  'behavior.scold-fat': { kind: 'motion', id: 'motion.stomp' },
  'behavior.hands-on-hips': { kind: 'pose', id: 'pose.hands-on-hips' },
  'behavior.chin-rest': { kind: 'pose', id: 'pose.chin-rest' },
  'behavior.head-pat': { kind: 'pose', id: 'pose.react-nuzzle' },
  'behavior.eat-rice': { kind: 'pose', id: 'pose.eat-cycle' },
  'behavior.work-focus': { kind: 'pose', id: 'pose.desk-type' },
  'behavior.wake': { kind: 'pose', id: 'pose.stretch-cycle' },
  'behavior.sleep': { kind: 'pose', id: 'pose.head-down' },
  'behavior.idle': { kind: 'pose', id: 'pose.arms-hang' },
};

function behaviorDirective(behavior: string): PetBehaviorTarget | null {
  return PET_BEHAVIOR_CAPABILITY_MAP[behavior] ?? null;
}

function actorOf(cue: Cue): string | null {
  const actor = (cue as { actor?: unknown }).actor;
  return typeof actor === 'string' && actor.trim() ? actor.trim() : null;
}

function textOf(pool: string, options: PetScenePlanOptions): string | null {
  if (!options.translate) return null;
  try {
    const key = pickPetLine(
      pool as Parameters<typeof pickPetLine>[0],
      options.random ? options.random() : undefined,
    );
    const text = options.translate(key).trim();
    return text || null;
  } catch {
    return null;
  }
}

function clampSayMs(ms: number | undefined): number | undefined {
  if (ms === undefined) return undefined;
  return Math.min(SAY_MAX_MS, Math.max(SAY_MIN_MS, Math.round(ms)));
}

function pushSay(
  steps: PetSequenceStep[],
  atMs: number,
  text: string,
  ms?: number,
): void {
  const trimmed = text.trim().slice(0, PET_PERFORMANCE_SAY_MAX_CHARS);
  if (!trimmed) return;
  steps.push({ atMs, directive: { kind: 'say', text: trimmed, durationMs: clampSayMs(ms) } });
}

/** 单条 cue → 指令；sequence 单独展开为多步 */
function mapCue(
  cue: Cue,
  atMs: number,
  options: PetScenePlanOptions,
  steps: PetSequenceStep[],
  kinds: Set<string>,
): void {
  switch (cue.kind) {
    case 'motion':
      steps.push({
        atMs,
        directive: { kind: 'motion', id: cue.motion, loop: cue.loop, fadeMs: cue.fadeMs },
      });
      return;
    case 'pose':
      steps.push({ atMs, directive: { kind: 'pose', id: cue.preset } });
      return;
    case 'expression':
      steps.push({ atMs, directive: { kind: 'expression', tag: cue.tag, holdMs: cue.holdMs } });
      return;
    case 'prop': {
      // hold 等价于先挂到手上；give / put-away 不在桌宠单形象能力内
      const action = cue.action === 'hold' ? 'attach' : cue.action;
      if (!SUPPORTED_PROP_ACTIONS.has(action)) {
        kinds.add('prop');
        return;
      }
      steps.push({
        atMs,
        directive: {
          kind: 'prop',
          prop: cue.prop,
          action,
          slot: cue.slot,
          position: cue.position,
        },
      });
      return;
    }
    case 'move': {
      const to = cue.to ?? (cue.target === 'center' ? { slot: 'center' } : null);
      if (!to) {
        kinds.add('move');
        return;
      }
      const facing =
        cue.facing === 'camera'
          ? 'camera'
          : cue.facing && typeof cue.facing === 'object' && 'angle' in cue.facing
            ? { angle: cue.facing.angle }
            : undefined;
      steps.push({ atMs, directive: { kind: 'move', to, facing, durationMs: cue.durationMs } });
      return;
    }
    case 'camera':
      steps.push({
        atMs,
        directive: {
          kind: 'camera',
          preset: cue.preset,
          target: cue.target,
          durationMs: cue.durationMs,
        },
      });
      return;
    case 'line': {
      const text = textOf(cue.pool, options);
      if (!text) {
        kinds.add('line');
        return;
      }
      pushSay(steps, atMs, text, cue.ms);
      return;
    }
    case 'speak': {
      const text = cue.text ?? (cue.pool ? textOf(cue.pool, options) : null);
      if (!text) {
        kinds.add('speak');
        return;
      }
      pushSay(steps, atMs, text);
      return;
    }
    case 'sequence':
      for (const step of cue.steps) {
        if (step.motion) {
          steps.push({
            atMs: atMs + step.at,
            directive: { kind: 'motion', id: step.motion, fadeMs: step.fadeMs },
          });
        }
        if (step.pose) steps.push({ atMs: atMs + step.at, directive: { kind: 'pose', id: step.pose } });
        if (step.gesture) kinds.add('gesture');
        if (step.behavior) {
          const mapped = behaviorDirective(step.behavior);
          if (mapped) steps.push({ atMs: atMs + step.at, directive: mapped });
          else kinds.add('behavior');
        }
      }
      return;
    case 'behavior': {
      const mapped = behaviorDirective(cue.behavior);
      if (mapped) steps.push({ atMs, directive: mapped });
      else kinds.add('behavior');
      return;
    }
    case 'wait':
      return;
    case 'look':
    case 'gesture':
    case 'sound':
    case 'branch':
    case 'effect':
    case 'emit':
      kinds.add(cue.kind);
      return;
  }
}

/**
 * 场戏 → 指令序列。
 *
 * 当前 actor 取 `cast[0]`；cue.actor 缺省或等于当前 actor 才执行。
 * `durationMs` 按最后一步 at + 动作估算，供 sequence 预算判断（v7.13 起 120s）。
 */
export function planPetScene(scene: Scene, options: PetScenePlanOptions = {}): PetScenePlan {
  const steps: PetSequenceStep[] = [];
  const kinds = new Set<string>();
  const actors = new Set<string>();
  const currentActor = scene.cast?.[0] ?? null;

  for (const beat of scene.beats) {
    const actor = actorOf(beat.cue);
    if (actor && actor !== currentActor) {
      actors.add(actor);
      continue;
    }
    mapCue(beat.cue, beat.at, options, steps, kinds);
  }

  steps.sort((a, b) => a.atMs - b.atMs);
  const durationMs = steps.reduce(
    (max, step) => Math.max(max, step.atMs + estimatePerformanceActionMs(step.directive)),
    0,
  );
  return {
    steps,
    durationMs,
    skipped: {
      kinds: [...kinds].slice(0, MAX_SKIPPED),
      actors: [...actors].slice(0, MAX_SKIPPED),
    },
  };
}
