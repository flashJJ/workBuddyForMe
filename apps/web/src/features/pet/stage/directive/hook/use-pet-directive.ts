'use client';

import * as React from 'react';
import type { WbfmPetBridge } from '@wbfm/shared/pet';
import {
  PET_PERFORMANCE_MAX_SEQUENCE_MS,
  petCommandChannels,
  petPerformanceRequestSchema,
  type PetPerformanceRejection,
  type PetPerformanceReceipt,
  type PetPerformanceRequest,
} from '@wbfm/shared/schemas';
import { createPerformanceSessionRuntime } from '@/features/stage/session';
import { getPetBridge } from '../../../pet-bridge';
import type { PetDirectiveOutcome, PetPropPlanBridge } from '../execute';
import { runDirectiveActivity, gateOutcome, type DirectiveRunOptions } from '../runtime/directive-runner';
import {
  createDirectiveActivity,
  DirectiveActivityRegistry,
  type DirectiveActivity,
} from '../runtime/pet-directive-registry';
import { cancelActivitySideEffects } from '../runtime/cancel-activity';
import { CompletedVrmaLoops, stopCompletedVrmaLoops } from './completed-vrma-loops';
import { normalizeDirectiveReceipt } from '../runtime/receipt';
import {
  directiveActionIntentContext,
  intentsForDirectiveCommand,
  planDirectiveSceneCommand,
} from '../runtime/action-intents';
import { boundedDirectiveId } from '../runtime/directive-ids';
import { installPetDirectiveDebug } from '../runtime/debug';
import type { PetStagePropPlacement } from '../prop-plan';

export interface PetDirectiveOptions extends DirectiveRunOptions {
  quiet: boolean; sleeping: boolean; dnd: boolean;
  bridge?: WbfmPetBridge | null;
  translate?: DirectiveRunOptions['translate'];
  /** 只清表演字幕桶；缺省时无法主动隐藏已有气泡。 */ clearLine?: () => void;
  /** 共享 session；缺省自建 independent runtime 供独立调用/测试。 */ session?: ReturnType<typeof createPerformanceSessionRuntime>;
  /** 模型切换时取消残留活动，避免旧模型 Promise 悬挂。 */ modelId?: string;
  /** 设置/控制器就绪后才上报 directive ready；缺省 true 兼容旧调用方。 */ ready?: boolean;
}

export type DirectiveCancelReason = 'cancelled' | 'quiet' | 'sleeping' | 'dnd';

function readRequestId(raw: unknown): string {
  const id = typeof raw === 'object' && raw !== null
    ? (raw as { requestId?: unknown }).requestId : undefined;
  if (typeof id !== 'string') return 'unknown';
  const normalized = id.trim();
  return normalized.length > 0 && normalized.length <= 64 ? normalized : 'unknown';
}

function rejected(
  reason: PetPerformanceRejection,
  detail: string,
  status?: 'rejected' | 'aborted',
): PetDirectiveOutcome {
  return { ok: false, reason, detail, ...(status ? { status } : {}) };
}

/** 桌宠窗订阅表演指令；返回本窗活动取消器，供跨源接管传原因并直接调用。 */
export function usePetDirective(
  options: PetDirectiveOptions,
): (reason?: DirectiveCancelReason, detail?: string) => void {
  const bridge = options.bridge === undefined ? getPetBridge() : options.bridge;
  const latest = React.useRef(options);
  latest.current = options;
  const generation = React.useRef(0);
  const activitySerial = React.useRef(0);
  const ownSessionRef = React.useRef<ReturnType<typeof createPerformanceSessionRuntime> | null>(null);
  // 即使首帧传入外部 session 也准备自有回退，避免 options.session 被移除时读到 null。
  if (!ownSessionRef.current) {
    ownSessionRef.current = createPerformanceSessionRuntime({ scope: 'pet-directive' });
  }
  const session = options.session ?? ownSessionRef.current;
  const registry = React.useMemo(() => new DirectiveActivityRegistry(session), [session]);
  const completedLoops = React.useMemo(() => new CompletedVrmaLoops(), []);
  const planRef = React.useRef<readonly PetStagePropPlacement[]>([]);
  const propPlan = React.useMemo<PetPropPlanBridge>(() => ({
    get: () => planRef.current,
    commit: (plan) => {
      planRef.current = plan;
      const controller = latest.current.controllerRef.current as {
        syncStageScene?: (owner: string, placements: readonly PetStagePropPlacement[] | null) => void;
        syncStageProps?: (placements: readonly PetStagePropPlacement[]) => void;
      } | null;
      if (controller?.syncStageScene) controller.syncStageScene('directive', plan);
      else controller?.syncStageProps?.(plan);
    },
  }), []);

  const cancel = React.useCallback((
    activity: DirectiveActivity,
    reason: 'cancelled' | 'quiet' | 'sleeping' | 'dnd' = 'cancelled',
    detail = '表演已取消',
  ) => {
    const current = latest.current.controllerRef.current as Parameters<typeof cancelActivitySideEffects>[1];
    // 热换模型后旧活动只能中止自己的加载 Promise，不能清理新控制器。
    const controller = activity.controller === current ? current : null;
    const isSettledLoop = activity.settled && activity.result?.status === 'completed';
    completedLoops.delete(activity.wireRequestId);
    if (isSettledLoop) {
      stopCompletedVrmaLoops(activity, controller);
      return;
    }
    cancelActivitySideEffects(activity, controller, latest.current.clearLine, reason, detail);
  }, [completedLoops]);

  const cancelAll = React.useCallback((
    reason: DirectiveCancelReason = 'cancelled',
    detail = '表演已取消',
  ) => {
    for (const activity of [...registry.values(), ...completedLoops.values()]) {
      cancel(activity, reason, detail);
    }
  }, [cancel, registry, completedLoops]);

  React.useEffect(() => installPetDirectiveDebug(registry, session), [registry, session]);

  const modelIdRef = React.useRef(options.modelId);
  React.useEffect(() => {
    if (modelIdRef.current === options.modelId) return;
    modelIdRef.current = options.modelId;
    for (const activity of [...registry.values(), ...completedLoops.values()]) {
      cancel(activity, 'cancelled', '切换模型');
    }
  }, [options.modelId, cancel, registry, completedLoops]);

  React.useEffect(() => {
    if (!bridge || typeof bridge.onDirective !== 'function') return;
    const unsubscribe = bridge.onDirective((raw) => {
      const startedAt = Date.now();
      const parsed = petPerformanceRequestSchema.safeParse(raw);
      const requestId = parsed.success ? parsed.data.requestId : readRequestId(raw);
      if (!parsed.success) {
        report(bridge, requestId, undefined, {
          ok: false, reason: 'unknown_capability', detail: '指令格式非法',
        }, startedAt);
        return;
      }
      const request = parsed.data;
      // rootRequestId 跨超时重试稳定；requestId 是主进程本次 attempt/wire ID。
      // 旧 preload/直接测试没有 root 字段时，两者相同。
      const rootRequestId = request.rootRequestId ?? requestId;
      const intentIds = {
        intentId: request.intentId ?? boundedDirectiveId('intent', rootRequestId),
        activityId: request.activityId ?? boundedDirectiveId('activity', rootRequestId),
      };
      const activity = createDirectiveActivity({
        requestId: rootRequestId,
        wireRequestId: requestId,
        ...intentIds,
        channels: petCommandChannels(request.command),
        generation: generation.current,
        serial: ++activitySerial.current,
        controller: latest.current.controllerRef.current as object | null,
        now: startedAt,
      });
      const existing = registry.findByRoot(rootRequestId);
      if (existing) {
        // 即使旧 attempt 的取消通知晚到，新 attempt 也能凭 root ID 先接管。
        // settle 只释放旧 owner；旧 Promise 随后因 settled=false 不再回执。
        cancel(existing, 'cancelled', '同一 requestId 的新尝试已接管');
        registry.settle(existing);
      }
      const conflict = registry.conflict(activity);
      if (conflict) {
        report(bridge, requestId, request, {
          ok: false,
          reason: 'busy',
          detail: `通道被上一条指令（${conflict.requestId}）占用`,
        }, startedAt);
        return;
      }
      // scene 根 claim 在注册前按真实计划逐项展开；门控/预检未过的计划不伪造关联。
      const gate = gateOutcome(latest.current);
      const scenePlan = gate ? null : planDirectiveSceneCommand(
        request.command, { translate: latest.current.translate },
      );
      const runnableScene = scenePlan && scenePlan.steps.length > 0 &&
        scenePlan.durationMs <= PET_PERFORMANCE_MAX_SEQUENCE_MS ? scenePlan : null;
      activity.actionIntents = intentsForDirectiveCommand(
        request.command, directiveActionIntentContext(activity), runnableScene,
      );
      const decisions = registry.register(activity);
      const blocked = decisions.find((decision) => !decision.accepted);
      if (blocked) {
        const owner = blocked.entry?.other;
        // 尚未启动 runner；settle 释放本 owner 已受理的其他通道，且不写 recent。
        registry.settle(activity);
        report(bridge, requestId, request, {
          ok: false,
          reason: 'busy',
          detail: owner ? `通道被 ${owner} 占用` : '表现通道当前不可用',
        }, startedAt);
        return;
      }
      void (async () => {
        let outcome: PetDirectiveOutcome;
        try {
          outcome = await runDirectiveActivity(request, {
            options: () => latest.current,
            propPlan,
            activity,
            ...(scenePlan ? { scenePlan } : {}),
            finalizeTrace: (item) => registry.finalize(item),
          });
        } catch {
          outcome = { ok: false, reason: 'unsupported_avatar', detail: '指令执行异常' };
        }
        if (activity.cancelled) {
          outcome = rejected(activity.cancelReason, activity.cancelDetail, 'aborted');
        }
        const currentGeneration = activity.generation === generation.current;
        registry.recordResult(activity, outcome, Math.max(activity.startedAt, Date.now()));
        completedLoops.track(activity, outcome.ok && !activity.cancelled);
        if (!registry.settle(activity) || !currentGeneration) {
          registry.finalize(activity);
          return;
        }
        registry.finalize(activity);
        // 回执 requestId 必须是本次 wire ID，主进程才能找到 pending；
        // 对调用方恢复原 ID 是主进程的职责。
        report(bridge, requestId, request, outcome, startedAt);
      })();
    });
    return unsubscribe;
  }, [bridge, propPlan, registry, completedLoops]);

  const ready = options.ready !== false;
  React.useEffect(() => {
    // 订阅 effect 先注册 onDirective；设置与控制器就绪后才上报，避免冷启动首指令被默认门控拒绝。
    if (ready && bridge && typeof bridge.onDirective === 'function') bridge.reportDirectiveReady?.();
  }, [bridge, ready]);
  React.useEffect(() => {
    if (!bridge || typeof bridge.onDirectiveCancel !== 'function') return;
    return bridge.onDirectiveCancel((requestId?: string) => {
      const targets = requestId !== undefined
        ? [registry.get(requestId) ?? completedLoops.take(requestId)]
          .filter((item): item is DirectiveActivity => Boolean(item))
        : [...registry.values(), ...completedLoops.values()];
      for (const activity of targets) cancel(activity);
    });
  }, [bridge, cancel, registry, completedLoops]);
  React.useEffect(() => {
    if (!options.quiet && !options.sleeping && !options.dnd) return;
    const gate = gateOutcome(options);
    if (gate && !gate.ok) {
      const reason = gate.reason === 'quiet' || gate.reason === 'sleeping' || gate.reason === 'dnd'
        ? gate.reason : 'cancelled';
      for (const activity of [...registry.values(), ...completedLoops.values()]) {
        cancel(activity, reason, gate.detail);
      }
    }
  }, [options.quiet, options.sleeping, options.dnd, cancel, registry, completedLoops]);
  React.useEffect(() => () => {
    generation.current += 1;
    for (const activity of [...registry.values(), ...completedLoops.values()]) {
      cancel(activity);
      registry.settle(activity);
    }
    completedLoops.clear();
    // 外部共享 session 还包含 script/presence，不能由 directive 卸载整体 reset。
    if (!options.session) session.reset();
  }, [cancel, registry, session, options.session, completedLoops]);
  return cancelAll;
}

function report(
  bridge: WbfmPetBridge,
  requestId: string,
  request: PetPerformanceRequest | undefined,
  outcome: PetDirectiveOutcome,
  startedAt: number,
): void {
  const finishedAt = Date.now();
  const association = {
    ...(request?.intentId ? { intentId: request.intentId } : {}),
    ...(request?.activityId ? { activityId: request.activityId } : {}),
  };
  const receipt: PetPerformanceReceipt = outcome.ok
    ? {
        requestId, ...association, status: 'completed', ok: true, startedAt, finishedAt,
        ...(outcome.skipped ? { skipped: outcome.skipped } : {}),
        ...(outcome.degraded?.length ? { degraded: outcome.degraded } : {}),
      }
    : {
        requestId, ...association, status: outcome.status ?? 'rejected', ok: false,
        startedAt, finishedAt, reason: outcome.reason, detail: outcome.detail,
        ...(outcome.missing?.length ? { missing: outcome.missing } : {}),
        ...(outcome.skipped ? { skipped: outcome.skipped } : {}),
        ...(outcome.degraded?.length ? { degraded: outcome.degraded } : {}),
      };
  try {
    bridge.reportDirectiveReceipt?.(normalizeDirectiveReceipt(receipt));
  } catch {
    // 窗口正在关闭：主进程按超时/关窗收尾。
  }
}
