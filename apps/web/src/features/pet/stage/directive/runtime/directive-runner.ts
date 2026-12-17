/**
 * v7.71 U1-3：单条 pet 请求的执行上下文。
 * 从 use-pet-directive 抽出，保持 hook 只负责订阅、门控和回执。
 */
import {
  checkPerformanceBudget,
  findMissingCapabilities,
  PET_PERFORMANCE_MAX_SEQUENCE_MS,
  PET_SCENE_INLINE_UNSUPPORTED_DETAIL,
  type CameraPreset,
  type PetPerformanceAction,
  type PetPerformanceRequest,
  type StageLightingPreset,
} from '@wbfm/shared/schemas';
import type { MessageKey } from '@wbfm/shared/i18n';
import { BUILT_IN_SCENES } from '@/features/avatar/registry';
import { getPetCapabilityManifest } from '../../../capabilities/manifest';
import { executePetDirective, type MotionCompletionReceipt, type PetDirectiveController, type PetDirectiveEnv, type PetDirectiveOutcome } from '../execute';
import type { PetPropPlanBridge } from '../execute';
import { planPetScene, type PetScenePlan, type PetSceneSkipped } from '../scene';
import {
  startPetSequence,
  type PetSequenceFailurePolicy,
  type PetSequenceStepEvent,
  type PetSequenceStepStatus,
} from '../sequence';
import { unknownSlotOf } from './directive-validation';
import type { DirectiveActivity } from './pet-directive-registry';
import { directiveActionIntentContext, intentForDirectiveAction } from './action-intents';
import { createDirectiveActivityTree } from './tree/activity-tree';
import { DirectiveResourceLinks, type DirectiveResourceLink } from './tree/resource-links';
import { parseScriptMotionReference } from '@/features/avatar';
import { waitForDirectiveController } from './controller/controller-ready';

export interface DirectiveRunOptions {
  quiet: boolean;
  sleeping: boolean;
  dnd: boolean;
  controllerRef: { current: unknown };
  showLine: (text: string, durationMs: number) => void;
  stage?: {
    setCameraPreset(preset: CameraPreset): void;
    setLightingPreset(preset: StageLightingPreset): void;
  } | null;
  wake?: () => void;
  translate?: (key: MessageKey) => string;
}

export interface DirectiveRunDeps {
  options: () => DirectiveRunOptions;
  propPlan: PetPropPlanBridge;
  activity: DirectiveActivity;
  /** U2-1：hook 注册根 claim 前已解析的场戏计划；复用同一计划避免重复翻译/随机。 */
  scenePlan?: PetScenePlan | null;
  /** U2-2：显式传入时覆盖子失败策略；场戏默认按 degrade 跳过可降级步骤。 */
  sequenceFailurePolicy?: PetSequenceFailurePolicy;
  finalizeTrace?: (activity: DirectiveActivity) => void;
}

export function gateOutcome(options: {
  quiet: boolean;
  sleeping: boolean;
  dnd: boolean;
}): PetDirectiveOutcome | null {
  if (options.quiet) return { ok: false, reason: 'quiet', detail: '安静模式开启' };
  if (options.sleeping) return { ok: false, reason: 'sleeping', detail: '她正在睡觉' };
  if (options.dnd) return { ok: false, reason: 'dnd', detail: '勿扰时段' };
  return null;
}

function withSceneSkipped(outcome: PetDirectiveOutcome, skipped: PetSceneSkipped): PetDirectiveOutcome {
  if (skipped.kinds.length === 0 && skipped.actors.length === 0) return outcome;
  return { ...outcome, skipped } as PetDirectiveOutcome;
}

async function runCommand(
  request: PetPerformanceRequest,
  deps: DirectiveRunDeps,
): Promise<PetDirectiveOutcome> {
  const { activity } = deps;
  const options = deps.options();
  const command = request.command;
  if (command.kind === 'scene') {
    if ('beats' in command) {
      return { ok: false, reason: 'unsupported_avatar', detail: PET_SCENE_INLINE_UNSUPPORTED_DETAIL };
    }
    const scene = BUILT_IN_SCENES.find((item) => item.id === command.sceneId);
    if (!scene) {
      return {
        ok: false,
        reason: 'unknown_capability',
        detail: `scene:${command.sceneId}`,
        missing: [{ kind: 'scene', id: command.sceneId }],
      };
    }
    const plan = deps.scenePlan ?? planPetScene(scene, { translate: options.translate });
    if (plan.steps.length === 0) {
      return withSceneSkipped(
        { ok: false, reason: 'unsupported_avatar', detail: '场戏没有当前角色可执行的 cue' },
        plan.skipped,
      );
    }
    if (plan.durationMs > PET_PERFORMANCE_MAX_SEQUENCE_MS) {
      return withSceneSkipped({
        ok: false,
        reason: 'budget_exceeded',
        detail: `场戏 ${plan.durationMs}ms 超过上限 ${PET_PERFORMANCE_MAX_SEQUENCE_MS}ms`,
      }, plan.skipped);
    }
    const outcome = await runCommand(
      { ...request, command: { kind: 'sequence', items: plan.steps, totalMs: plan.durationMs } },
      { ...deps, sequenceFailurePolicy: deps.sequenceFailurePolicy ?? 'degrade' },
    );
    return withSceneSkipped(outcome, plan.skipped);
  }

  const budget = checkPerformanceBudget(command);
  if (budget) return { ok: false, reason: budget.reason, detail: budget.detail };
  const missing = findMissingCapabilities(command, getPetCapabilityManifest());
  if (missing.length > 0) {
    return {
      ok: false,
      reason: 'unknown_capability',
      detail: `当前形象缺少 ${missing.length} 项能力`,
      missing,
    };
  }
  const unknownSlot = unknownSlotOf(command);
  if (unknownSlot) return { ok: false, reason: 'unknown_capability', detail: `未知槽位 ${unknownSlot}` };

  options.wake?.();
  if (!options.controllerRef.current) {
    await waitForDirectiveController({
      controllerRef: options.controllerRef,
      signal: activity.abortController.signal,
      isCancelled: () => activity.cancelled,
    });
    if (activity.cancelled || activity.abortController.signal.aborted) {
      return { ok: false, reason: 'cancelled', detail: '表演已取消', status: 'aborted' };
    }
  }
  // 绑定本次活动的控制器；后续热换模型不得把清理/回执转到新实例。
  activity.controller = options.controllerRef.current as object | null;
  const frameId = () => {
    // 热换模型后，旧活动只能观察自己发起时的控制器；不能给新实例记 frameId。
    if (options.controllerRef.current !== activity.controller) return null;
    const controller = options.controllerRef.current as {
      spatialDebug?: () => { frameId?: unknown } | null;
    } | null;
    const value = controller?.spatialDebug?.()?.frameId;
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
  };
  activity.resources = new DirectiveResourceLinks(activity.activityId, frameId, activity.intentId);
  const startResource = (action: PetPerformanceAction, index: number | null): DirectiveResourceLink | null => {
    if (action.kind === 'motion') {
      const isVrma = parseScriptMotionReference(action.id)?.kind === 'vrma';
      const link = activity.resources!.start(index, isVrma ? 'vrma' : 'procedural');
      link.assetId = action.id;
      if (isVrma) link.phase = 'requested';
      return link;
    }
    if (action.kind === 'prop') {
      const link = activity.resources!.start(index, 'prop');
      link.propId = action.prop;
      link.action = action.action;
      return link;
    }
    if (action.kind === 'move') return activity.resources!.start(index, 'root');
    return null;
  };
  const env: PetDirectiveEnv = {
    controller: options.controllerRef.current as PetDirectiveController | null,
    showLine: options.showLine,
    stage: options.stage ?? null,
    propPlan: deps.propPlan,
    isCancelled: () => activity.cancelled,
    signal: activity.abortController.signal,
  };
  const intentContext = directiveActionIntentContext(activity);
  const traceIntent = (index: number, action: PetPerformanceAction) => {
    const intent = intentForDirectiveAction(action, index, intentContext)?.intent;
    return intent ? { intentId: intent.intentId, channels: [...intent.channels] } : null;
  };
  let vrmaSerial = 0;
  const execute = async (action: PetPerformanceAction, childSignal?: AbortSignal, index: number | null = null) => {
    if (activity.cancelled || childSignal?.aborted) {
      return { ok: false, reason: 'cancelled', detail: '表演已取消', status: 'aborted' } as const;
    }
    const link = startResource(action, index);
    const motionRef = action.kind === 'motion' ? parseScriptMotionReference(action.id) : null;
    const isVrma = motionRef?.kind === 'vrma';
    if (action.kind === 'motion' && !isVrma) activity.motionIds.add(motionRef?.id ?? action.id);
    if (action.kind === 'pose') activity.poseIds.add(action.id);
    if (action.kind === 'move') activity.moves += 1;
    if (action.kind === 'prop' && (action.action === 'sit' || action.action === 'stand')) {
      activity.seat = true;
    }
    const requestKey = `${isVrma ? 'vrma' : 'motion'}:${activity.owner}:${++vrmaSerial}`;
    const vrma = isVrma ? {
      requestKey,
      onVrmaStarted: (key: string, loop: boolean) => {
        activity.vrmaRequestKeys.add(key);
        if (loop) activity.vrmaLoopRequestKeys.add(key);
        if (link) link.requestKey = key;
      },
    } : motionRef ? { requestKey } : {};
    const stepEnv = {
      ...env,
      ...vrma,
      onSitStarted: (revision: number | null) => {
        activity.seatStarted = true;
        activity.seatRevision = revision;
        if (link) link.seatRevision = revision ?? undefined;
      },
      onMoveStarted: (revision: number | null) => {
        if (revision !== null) activity.moveRevisions.push(revision);
        if (link) link.moveRevision = revision ?? undefined;
      },
      onMotionReceipt: (receipt: MotionCompletionReceipt) => { if (link) { link.completion = receipt; if (receipt.requestKey) link.requestKey = receipt.requestKey; } },
      ...(childSignal ? {
        signal: childSignal,
        isCancelled: () => activity.cancelled || childSignal.aborted,
      } : {}),
    };
    try {
      return await executePetDirective(action, stepEnv);
    } finally {
      if (link) {
        if (link.kind === 'vrma') link.phase = 'execute-settled';
        activity.resources?.finish(link);
      }
    }
  };
  if (command.kind !== 'sequence') {
    const intent = traceIntent(0, command) ?? undefined;
    traceStep(activity, 0, command.kind, 'started', undefined, intent);
    try {
      const outcome = await execute(command);
      const aborted = activity.cancelled || (!outcome.ok && outcome.status === 'aborted');
      const status = aborted ? 'aborted' : outcome.ok ? 'completed' : 'failed';
      const reason = activity.cancelled ? activity.cancelReason : outcome.ok ? undefined : outcome.reason;
      traceStep(activity, 0, command.kind, status, reason, intent);
      return outcome;
    } catch (error) {
      traceStep(activity, 0, command.kind, activity.cancelled ? 'aborted' : 'failed',
        activity.cancelled ? activity.cancelReason : 'unsupported_avatar', intent);
      throw error;
    }
  }

  activity.children = createDirectiveActivityTree({
    parentActivityId: activity.activityId,
    rootActivityId: activity.activityId,
    requestId: activity.requestId,
    generation: activity.generation,
    parentSignal: activity.abortController.signal,
    reasonForParentAbort: () => activity.cancelled ? activity.cancelReason : undefined,
  });
  const handle = startPetSequence(command, {
    execute,
    activityTree: activity.children,
    isCancelled: () => activity.cancelled,
    cancelReason: () => activity.cancelled ? activity.cancelReason : undefined,
    onStep: (event) => { activity.steps.push(event); },
    intentForStep: traceIntent,
    ...(deps.sequenceFailurePolicy ? { failurePolicy: deps.sequenceFailurePolicy } : {}),
    onTraceIdle: () => deps.finalizeTrace?.(activity),
  });
  activity.handle = handle;
  try {
    return await handle.done;
  } finally {
    activity.handle = null;
  }
}

export async function runDirectiveActivity(
  request: PetPerformanceRequest,
  deps: DirectiveRunDeps,
): Promise<PetDirectiveOutcome> {
  const gate = gateOutcome(deps.options());
  if (gate) return gate;
  return runCommand(request, deps);
}

function traceStep(
  activity: DirectiveActivity,
  index: number,
  kind: PetPerformanceAction['kind'],
  status: PetSequenceStepStatus,
  reason?: PetSequenceStepEvent['reason'],
  intent?: PetSequenceStepEvent['intent'],
): void {
  activity.steps.push({
    index, atMs: 0, kind, status, at: Date.now(),
    ...(reason ? { reason } : {}),
    ...(intent ? { intent } : {}),
  });
}
