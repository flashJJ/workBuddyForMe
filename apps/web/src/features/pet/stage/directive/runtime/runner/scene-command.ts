/**
 * v7.22：场戏指令规划与 skipped 汇总（从 directive-runner.ts 抽出）。
 */
import {
  PET_PERFORMANCE_MAX_SEQUENCE_MS,
  PET_SCENE_INLINE_UNSUPPORTED_DETAIL,
  type PetPerformanceRequest,
} from '@wbfm/shared/schemas';
import { BUILT_IN_SCENES } from '@/features/avatar/registry';
import type { PetDirectiveOutcome } from '../../execute';
import { planPetScene, type PetScenePlan, type PetSceneSkipped } from '../../scene';
import type { PetSequenceFailurePolicy } from '../../sequence';
import type { DirectiveRunDeps, DirectiveRunOptions } from './contracts';

export type SceneCommand = Extract<PetPerformanceRequest['command'], { kind: 'scene' }>;

export type SceneCommandDecision =
  | { kind: 'failure'; outcome: PetDirectiveOutcome }
  | {
      kind: 'sequence';
      steps: PetScenePlan['steps'];
      durationMs: number;
      failurePolicy: PetSequenceFailurePolicy;
      skipped: PetSceneSkipped;
    };

export function withSceneSkipped(outcome: PetDirectiveOutcome, skipped: PetSceneSkipped): PetDirectiveOutcome {
  if (skipped.kinds.length === 0 && skipped.actors.length === 0) return outcome;
  return { ...outcome, skipped } as PetDirectiveOutcome;
}

/** 场戏指令的前置规划：不可执行直接给失败结论，可执行则产出 sequence 改写参数。 */
export function planSceneCommand(
  command: SceneCommand,
  deps: Pick<DirectiveRunDeps, 'scenePlan' | 'sequenceFailurePolicy'>,
  options: DirectiveRunOptions,
): SceneCommandDecision {
  if ('beats' in command) {
    return {
      kind: 'failure',
      outcome: { ok: false, reason: 'unsupported_avatar', detail: PET_SCENE_INLINE_UNSUPPORTED_DETAIL },
    };
  }
  const scene = BUILT_IN_SCENES.find((item) => item.id === command.sceneId);
  if (!scene) {
    return {
      kind: 'failure',
      outcome: {
        ok: false,
        reason: 'unknown_capability',
        detail: `scene:${command.sceneId}`,
        missing: [{ kind: 'scene', id: command.sceneId }],
      },
    };
  }
  const plan = deps.scenePlan ?? planPetScene(scene, { translate: options.translate });
  if (plan.steps.length === 0) {
    return {
      kind: 'failure',
      outcome: withSceneSkipped(
        { ok: false, reason: 'unsupported_avatar', detail: '场戏没有当前角色可执行的 cue' },
        plan.skipped,
      ),
    };
  }
  if (plan.durationMs > PET_PERFORMANCE_MAX_SEQUENCE_MS) {
    return {
      kind: 'failure',
      outcome: withSceneSkipped(
        {
          ok: false,
          reason: 'budget_exceeded',
          detail: `场戏 ${plan.durationMs}ms 超过上限 ${PET_PERFORMANCE_MAX_SEQUENCE_MS}ms`,
        },
        plan.skipped,
      ),
    };
  }
  return {
    kind: 'sequence',
    steps: plan.steps,
    durationMs: plan.durationMs,
    failurePolicy: deps.sequenceFailurePolicy ?? 'degrade',
    skipped: plan.skipped,
  };
}
