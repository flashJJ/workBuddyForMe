/**
 * v7.9 Task 6：目标指示的门控契约（从 indicator-contract 拆出守行数门禁）。
 * 无 React/定时器/窗口依赖；只判定是否允许展示，不触碰候选与视图。
 */
import type { ApproachPhase } from '@wbfm/shared/schemas';
import type { PetApproachOrigin } from '@wbfm/shared/pet';

export type IndicatorOrigin = PetApproachOrigin;

export const INDICATOR_LOW_CONFIDENCE = 0.6;
export const INDICATOR_MAX_CANDIDATES = 8;

export const INDICATOR_ACTIVE_PHASES: ReadonlySet<ApproachPhase> = new Set([
  'looking',
  'approaching',
  'arrived',
  'indicating',
]);

export interface IndicatorGateInput {
  origin: IndicatorOrigin;
  sleeping?: boolean;
  quiet?: boolean;
  voiceActive?: boolean;
  speaking?: boolean;
  meeting?: boolean;
  game?: boolean;
  busy?: boolean;
  dnd?: boolean;
}

export interface IndicatorGateDecision {
  allow: boolean;
  reason: string;
  origin: IndicatorOrigin;
}

/**
 * 后台观察建议在说话/会议/游戏/忙碌/勿扰时不主动弹出；
 * 用户明确请求可直接展示，但睡眠/安静始终不显示。
 */
export function evaluateIndicatorGate(input: IndicatorGateInput | null | undefined): IndicatorGateDecision {
  const origin: IndicatorOrigin = input?.origin === 'user-request' ? 'user-request' : 'background';
  if (!input || typeof input !== 'object') return { allow: false, reason: 'invalid-gate', origin };
  if (input.sleeping === true) return { allow: false, reason: 'sleeping', origin };
  if (input.quiet === true) return { allow: false, reason: 'quiet', origin };
  if (origin === 'user-request') return { allow: true, reason: 'user-request', origin };
  if (input.meeting === true) return { allow: false, reason: 'meeting', origin };
  if (input.game === true) return { allow: false, reason: 'game', origin };
  if (input.speaking === true || input.voiceActive === true) return { allow: false, reason: 'speaking', origin };
  if (input.busy === true) return { allow: false, reason: 'busy', origin };
  if (input.dnd === true) return { allow: false, reason: 'dnd', origin };
  return { allow: true, reason: 'background-idle', origin };
}
