/**
 * v6.0 M1：身体过渡规则（纯策略，不依赖渲染）。
 *
 * - 同肢体（头/躯干/手臂/腿）连续动作：串行 + crossfade，默认 120ms；
 * - 不同肢体：可以并行，各自独立落盘，不需要互相淡出。
 *
 * 运行时由动作层按该策略设置 fade；单测用矩阵覆盖手臂/躯干/头组合。
 */

export const BODY_LIMBS = ['head', 'torso', 'arms', 'legs'] as const;
export type BodyLimb = (typeof BODY_LIMBS)[number];

/** 同肢体切换的默认交叉淡化时长（v6.0 M1 统一口径） */
export const DEFAULT_CROSSFADE_MS = 120;

export type TransitionMode = 'crossfade' | 'parallel';

export interface LimbTiming {
  /** 相对场景起点（毫秒） */
  at: number;
  /** 持续时长；0 = 瞬时姿势 */
  durationMs?: number;
  limbs: readonly BodyLimb[];
}

export interface TransitionDecision {
  from: number;
  to: number;
  mode: TransitionMode;
  fadeMs: number;
}

export function limbsOverlap(
  a: readonly BodyLimb[],
  b: readonly BodyLimb[],
): boolean {
  for (const limb of a) if (b.includes(limb)) return true;
  return false;
}

/** 两段身体动作的过渡决策：同肢体串行 crossfade，不同肢体并行 */
export function decideTransition(
  previous: LimbTiming,
  next: LimbTiming,
): Omit<TransitionDecision, 'from' | 'to'> {
  return limbsOverlap(previous.limbs, next.limbs)
    ? { mode: 'crossfade', fadeMs: DEFAULT_CROSSFADE_MS }
    : { mode: 'parallel', fadeMs: 0 };
}

/** 生成相邻步骤的过渡矩阵（索引指向输入顺序） */
export function buildTransitionMatrix(
  steps: readonly LimbTiming[],
): TransitionDecision[] {
  const out: TransitionDecision[] = [];
  for (let index = 1; index < steps.length; index += 1) {
    const previous = steps[index - 1];
    const next = steps[index];
    if (!previous || !next) continue;
    out.push({ from: index - 1, to: index, ...decideTransition(previous, next) });
  }
  return out;
}
