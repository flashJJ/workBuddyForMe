/** VrmFaceLayer 表情映射与权重逼近模型（批次 18 从 vrm-face-layer.ts 外提，守 260 行预警） */
import type { ExpressionTag } from '../../expression/expression-parser';

/** three-vrm expressionManager preset 名；null = 不叠加任何预设（自然睁眼） */
export const VRM_EXPRESSION_MAP: Record<ExpressionTag, string | null> = {
  joy: 'happy',
  sadness: 'sad',
  anger: 'angry',
  // neutral 不能映射到 relaxed：多数模型 relaxed 会半闭眼，待机会显得一直眯眼
  neutral: null,
  surprise: 'surprised',
  disgust: 'angry',
  fear: 'sad',
  smirk: 'surprised',
};

/** 会被本层整体清 0 的 preset 名（避免残留表情叠加） */
export const PRESET_NAMES = ['happy', 'sad', 'angry', 'relaxed', 'surprised'] as const;

/** v6.18：表情/口型过渡时长（秒） */
export const EXPRESSION_RAMP_SECONDS = 0.18;
export const LIP_ATTACK_SECONDS = 0.08;
export const LIP_RELEASE_SECONDS = 0.14;
/** 说话态但电平持续为 0 时停掉正弦兜底，避免“嘴一直张着” */
export const SILENT_SPEAKING_LIMIT_MS = 1_500;
export const VISEME_NAMES = ['aa', 'ih', 'ou', 'ee', 'oh'] as const;

export function approach(current: number, target: number, maxDelta: number): number {
  const diff = target - current;
  if (Math.abs(diff) <= maxDelta) return target;
  return current + Math.sign(diff) * maxDelta;
}

/** 目标权重表按固定步长逼近；并集保证退场的 morph 也能平滑归零 */
export function smoothWeights(
  current: ReadonlyMap<string, number>,
  target: ReadonlyMap<string, number>,
  maxDelta: number,
): ReadonlyMap<string, number> {
  const next = new Map<string, number>();
  for (const name of new Set([...current.keys(), ...target.keys()])) {
    const value = approach(current.get(name) ?? 0, target.get(name) ?? 0, maxDelta);
    if (value > 0.001) next.set(name, value);
  }
  return next;
}
