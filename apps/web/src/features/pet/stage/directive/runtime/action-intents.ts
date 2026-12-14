/**
 * U2-1：pet 单步动作 → PerformanceIntent 的运行时关联。
 * 只做归一与 ID 派生，不执行仲裁；root 活动仍持有统一 owner 与取消边界。
 */
import {
  adaptPetActionToIntent,
  type IntentEnvelope,
  type PetPerformanceAction,
  type PetPerformanceCommand,
  type PerformanceIntent,
} from '@wbfm/shared/schemas';
import type { DirectiveActivity } from './pet-directive-registry';
import { stepIntentId } from './directive-ids';

export interface DirectiveActionIntentContext {
  requestId: string;
  intentId: string;
  activityId: string;
  generation: number;
  now?: () => number;
}

export function directiveActionIntentContext(
  activity: DirectiveActivity,
): DirectiveActionIntentContext {
  return {
    requestId: activity.requestId,
    intentId: activity.intentId,
    activityId: activity.activityId,
    generation: activity.generation,
    now: () => activity.startedAt,
  };
}

/** 同一 root 内稳定派生；index 与 sequence/单步轨迹下标一致。 */
export function intentForDirectiveAction(
  action: PetPerformanceAction,
  index: number,
  ctx: DirectiveActionIntentContext,
): IntentEnvelope | null {
  return adaptPetActionToIntent(action, {
    intentId: stepIntentId(ctx.intentId, index),
    activityId: ctx.activityId,
    requestId: ctx.requestId,
    generation: ctx.generation,
    createdAt: ctx.now?.() ?? Date.now(),
    source: 'ai',
  });
}

/** scene 需先由 runner 展开，注册前不伪造其子步骤；sequence 在此静态展开。 */
export function intentsForDirectiveCommand(
  command: PetPerformanceCommand,
  ctx: DirectiveActionIntentContext,
): PerformanceIntent[] {
  if (command.kind === 'scene') return [];
  const actions = command.kind === 'sequence'
    ? command.items.map((item) => item.directive)
    : [command];
  return actions.flatMap((action, index) => {
    const intent = intentForDirectiveAction(action, index, ctx)?.intent;
    return intent ? [intent] : [];
  });
}
