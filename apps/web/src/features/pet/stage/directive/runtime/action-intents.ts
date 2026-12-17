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
import { BUILT_IN_SCENES } from '@/features/avatar/registry';
import { planPetScene, type PetScenePlan, type PetScenePlanOptions } from '../scene';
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

/** scene 注册根 claim 前按真实计划解析；inline/未知场戏返回 null，交 runner 保持原拒绝回执。 */
export function planDirectiveSceneCommand(
  command: PetPerformanceCommand,
  options: PetScenePlanOptions = {},
): PetScenePlan | null {
  if (command.kind !== 'scene' || 'beats' in command) return null;
  const scene = BUILT_IN_SCENES.find((item) => item.id === command.sceneId);
  return scene ? planPetScene(scene, options) : null;
}

/** sequence/scene 均按真实计划逐项展开；未提供有效 plan 时不伪造 scene 子步骤。 */
export function intentsForDirectiveCommand(
  command: PetPerformanceCommand,
  ctx: DirectiveActionIntentContext,
  scenePlan: PetScenePlan | null = null,
): PerformanceIntent[] {
  let actions: readonly PetPerformanceAction[];
  if (command.kind === 'scene') {
    if (!scenePlan) return [];
    actions = scenePlan.steps.map((step) => step.directive);
  } else {
    actions = command.kind === 'sequence'
      ? command.items.map((item) => item.directive)
      : [command];
  }
  return actions.flatMap((action, index) => {
    const intent = intentForDirectiveAction(action, index, ctx)?.intent;
    return intent ? [intent] : [];
  });
}
