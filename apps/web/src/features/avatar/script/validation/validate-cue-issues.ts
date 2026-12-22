/** 剧本 cue 白名单与时长校验 helper（从 validation/validate.ts 外提，守 260 行预警） */
import {
  isWithinWalkable,
  type Cue,
  type SequenceStep,
} from '@wbfm/shared/schemas';
import { PROP_PAIRS } from '../../vrm/props/prop-manifest';
import type { ScriptPrimitiveSets } from './registry';
import { parseScriptMotionReference } from '../../motion/directive/motion-reference';

const MAX_HOLD_MS = 60_000;
const MAX_WAIT_MS = 600_000;
const MAX_TEXT_LENGTH = 200;

/** 可选数值的 0..max 校验；undefined 表示未设置，直接通过 */
function rangeIssue(value: number | undefined, max: number, label: string): string | null {
  if (value === undefined) return null;
  if (!Number.isFinite(value) || value < 0 || value > max) return `${label} 超出 0..${max}`;
  return null;
}

function textIssue(value: string | undefined, label: string): string | null {
  if (value === undefined) return null;
  const text = value.trim();
  if (!text) return `${label} 为空`;
  return text.length <= MAX_TEXT_LENGTH ? null : `${label} 超过 ${MAX_TEXT_LENGTH} 字`;
}

/** v6.0：sequence 步骤与单条 body cue 用同一套白名单 */
export function sequenceStepIssue(step: SequenceStep, primitives: ScriptPrimitiveSets): string | null {
  if (step.motion !== undefined) {
    const reference = parseScriptMotionReference(step.motion);
    if (!reference) return `非法 motion 引用 ${step.motion}`;
    if (reference.kind === 'procedural' && !primitives.motions.has(reference.id)) {
      return `未登记 motion ${reference.id}`;
    }
  }
  if (
    step.pose !== undefined &&
    !primitives.presets.has(step.pose) &&
    !primitives.poses.has(step.pose)
  ) {
    return `未知 pose 预设 ${step.pose}`;
  }
  if (step.gesture !== undefined && !primitives.gestures.has(step.gesture)) {
    return `未知手势 ${step.gesture}`;
  }
  if (step.behavior !== undefined && !primitives.behaviors.has(step.behavior)) {
    return `未登记 behavior ${step.behavior}`;
  }
  return null;
}

function propIssue(
  cue: Extract<Cue, { kind: 'prop' }>,
  primitives: ScriptPrimitiveSets,
): string | null {
  const kind = primitives.props.get(cue.prop);
  if (!kind) return `未登记道具 ${cue.prop}`;
  const stageAction = cue.action === 'show' || cue.action === 'hide';
  if (stageAction !== (kind === 'stage')) {
    return `道具动作与类型不匹配 ${cue.prop}/${cue.action}`;
  }
  if (cue.pair) {
    const base = primitives.props.get(cue.pair.base);
    const on = primitives.props.get(cue.pair.on);
    if (!base) return `未登记道具 ${cue.pair.base}`;
    if (!on) return `未登记道具 ${cue.pair.on}`;
    if (cue.pair.base === cue.pair.on) return 'pair 不能引用同一道具';
    if (base !== 'stage') return `pair base 必须是场景道具 ${cue.pair.base}`;
    if (on !== 'hand') return `pair on 必须是手持道具 ${cue.pair.on}`;
    if (!PROP_PAIRS.some((pair) => pair.base === cue.pair?.base && pair.on === cue.pair?.on)) {
      return `不允许的道具组合 ${cue.pair.base}+${cue.pair.on}`;
    }
  }
  return null;
}

export function cueIssue(cue: Cue, primitives: ScriptPrimitiveSets): string | null {
  switch (cue.kind) {
    case 'pose':
      // 允许注册表里的 pose id，也允许预设 id（两者在场景里都可能出现）
      return primitives.presets.has(cue.preset) || primitives.poses.has(cue.preset)
        ? null
        : `未知 pose 预设 ${cue.preset}`;
    case 'gesture':
      if (!primitives.gestures.has(cue.gesture)) return `未知手势 ${cue.gesture}`;
      return rangeIssue(cue.intensity, 1, 'gesture intensity');
    case 'motion': {
      const reference = parseScriptMotionReference(cue.motion);
      if (!reference) return `非法 motion 引用 ${cue.motion}`;
      if (reference.kind === 'vrma') return null;
      return primitives.motions.has(reference.id) ? null : `未登记 motion ${reference.id}`;
    }
    case 'behavior':
      return primitives.behaviors.has(cue.behavior) ? null : `未登记 behavior ${cue.behavior}`;
    case 'prop':
      return propIssue(cue, primitives);
    case 'scene':
      return primitives.scenes.has(cue.scene) ? null : `未登记场景组 ${cue.scene}`;
    case 'expression':
      if (!primitives.expressions.has(cue.tag)) return `未知表情 ${cue.tag}`;
      return rangeIssue(cue.holdMs, MAX_HOLD_MS, 'expression holdMs');
    case 'look':
      if (!primitives.lookTargets.has(cue.target)) return `未知视线目标 ${cue.target}`;
      return (
        rangeIssue(cue.weight, 1, 'look weight') ??
        rangeIssue(cue.holdMs, MAX_HOLD_MS, 'look holdMs')
      );
    case 'line':
      if (!primitives.pools.has(cue.pool)) return `未登记台词池 ${cue.pool}`;
      return rangeIssue(cue.ms, MAX_HOLD_MS, 'line ms');
    case 'speak': {
      const issue = textIssue(cue.text, 'speak text');
      if (issue) return issue;
      if (cue.text?.trim()) return null;
      return cue.pool && primitives.pools.has(cue.pool) ? null : 'speak 缺少 text 或合法 pool';
    }
    case 'wait':
      return rangeIssue(cue.ms, MAX_WAIT_MS, 'wait ms');
    case 'branch':
      return null;
    case 'sequence':
      // 步骤级失败在 sanitizeCue 里逐条剔除（T1.5），不整段丢弃
      return null;
    case 'camera':
    case 'scale':
      return null;
    case 'move':
      // v6.0 M2：米制目标必须落在可行走区域内（槽位/靠近目标在运行时解析）
      return cue.to && 'x' in cue.to && !isWithinWalkable(cue.to)
        ? `走位目标越界 (${cue.to.x}, ${cue.to.z})`
        : null;
    case 'sound':
    case 'effect':
    case 'emit':
      // 仍为保留 cue：允许存在，运行时忽略并 warn
      return null;
    default:
      return `未知 cue ${(cue as Cue).kind}`;
  }
}
