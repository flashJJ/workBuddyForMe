'use client';

import * as React from 'react';
import type { WbfmPetBridge } from '@wbfm/shared/pet';
import type { MessageKey } from '@wbfm/shared/i18n';
import {
  checkPerformanceBudget,
  findMissingCapabilities,
  petPerformanceRequestSchema,
  PET_PERFORMANCE_MAX_SEQUENCE_MS,
  PET_SCENE_INLINE_UNSUPPORTED_DETAIL,
  type CameraPreset,
  type PetPerformanceAction,
  type PetPerformanceCommand,
  type PetPerformanceReceipt,
  type PetPerformanceRequest,
  type StageLightingPreset,
} from '@wbfm/shared/schemas';
import { BUILT_IN_SCENES } from '@/features/avatar/registry';
import { getPetCapabilityManifest } from '../../capabilities/manifest';
import { getPetBridge } from '../../pet-bridge';
import {
  executePetDirective,
  type PetDirectiveController,
  type PetDirectiveEnv,
  type PetDirectiveOutcome,
  type PetPropPlanBridge,
} from './execute';
import type { PetStagePropPlacement } from './prop-plan';
import { planPetScene, type PetSceneSkipped } from './scene';
import { startPetSequence, type PetSequenceHandle } from './sequence';
import { petSlotToPoint } from './stage-points';

export interface PetDirectiveOptions {
  controllerRef: React.MutableRefObject<unknown>;
  showLine: (text: string, durationMs: number) => void;
  quiet: boolean;
  sleeping: boolean;
  dnd: boolean;
  /** v6.3 M2：机位/灯光桥（仅 VRM 传入；Live2D 缺省 null） */
  stage?: {
    setCameraPreset(preset: CameraPreset): void;
    setLightingPreset(preset: StageLightingPreset): void;
  } | null;
  /** v6.3 M3：执行前唤醒（背对 → 面向用户），外部导戏不应看到背影 */
  wake?: () => void;
  /** 测试注入；缺省读 window.wbfm.pet */
  bridge?: WbfmPetBridge | null;
  /** v6.4 M4：场戏台词池翻译（缺省时 line/pool 类 cue 记跳过） */
  translate?: (key: MessageKey) => string;
}

interface RunContext {
  propPlan: PetPropPlanBridge;
  active: React.MutableRefObject<PetSequenceHandle | null>;
  /** 本次请求是否已被用户/门控中止；单步座椅等待也读它 */
  cancelled: boolean;
}

function readRequestId(raw: unknown): string {
  if (typeof raw === 'object' && raw !== null) {
    const id = (raw as { requestId?: unknown }).requestId;
    if (typeof id === 'string' && id.length > 0) return id;
  }
  return 'unknown';
}

/** 整条命令里的槽位引用（sequence 预检，避免演到一半才失败） */
function unknownSlotOf(command: PetPerformanceCommand): string | null {
  const check = (action: PetPerformanceAction): string | null => {
    if (action.kind === 'prop') {
      return action.slot && !petSlotToPoint(action.slot) ? action.slot : null;
    }
    if (action.kind === 'move' && 'slot' in action.to) {
      return petSlotToPoint(action.to.slot) ? null : action.to.slot;
    }
    return null;
  };
  if (command.kind === 'sequence') {
    for (const item of command.items) {
      const slot = check(item.directive);
      if (slot) return slot;
    }
    return null;
  }
  if (command.kind === 'scene') return null;
  return check(command);
}

function gateOutcome(options: PetDirectiveOptions): PetDirectiveOutcome | null {
  if (options.quiet) return { ok: false, reason: 'quiet', detail: '安静模式开启' };
  if (options.sleeping) return { ok: false, reason: 'sleeping', detail: '她正在睡觉' };
  if (options.dnd) return { ok: false, reason: 'dnd', detail: '勿扰时段' };
  return null;
}

/** 场戏回执附诊断信息；无跳过项时保持原样 */
function withSceneSkipped(
  outcome: PetDirectiveOutcome,
  skipped: PetSceneSkipped,
): PetDirectiveOutcome {
  if (skipped.kinds.length === 0 && skipped.actors.length === 0) return outcome;
  return { ...outcome, skipped } as PetDirectiveOutcome;
}

/** 门控 → 预算 → 能力清单 → 槽位 → 执行（sequence 由调度器编排） */
async function runDirective(
  options: PetDirectiveOptions,
  request: PetPerformanceRequest,
  ctx: RunContext,
): Promise<PetDirectiveOutcome> {
  const gate = gateOutcome(options);
  if (gate) return gate;

  const command = request.command;
  if (command.kind === 'scene') {
    if ('beats' in command) {
      return {
        ok: false,
        reason: 'unsupported_avatar',
        detail: PET_SCENE_INLINE_UNSUPPORTED_DETAIL,
      };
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
    const plan = planPetScene(scene, { translate: options.translate });
    if (plan.steps.length === 0) {
      return withSceneSkipped(
        { ok: false, reason: 'unsupported_avatar', detail: '场戏没有当前角色可执行的 cue' },
        plan.skipped,
      );
    }
    if (plan.durationMs > PET_PERFORMANCE_MAX_SEQUENCE_MS) {
      return withSceneSkipped(
        {
          ok: false,
          reason: 'budget_exceeded',
          detail: `场戏 ${plan.durationMs}ms 超过上限 ${PET_PERFORMANCE_MAX_SEQUENCE_MS}ms`,
        },
        plan.skipped,
      );
    }
    // 复用 sequence 的预算/能力/槽位校验与调度，避免两套执行口径
    const outcome = await runDirective(
      options,
      {
        requestId: request.requestId,
        command: { kind: 'sequence', items: plan.steps, totalMs: plan.durationMs },
      },
      ctx,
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
      detail: missing.map((item) => `${item.kind}:${item.id}`).join(', '),
      missing,
    };
  }
  const unknownSlot = unknownSlotOf(command);
  if (unknownSlot) {
    return { ok: false, reason: 'unknown_capability', detail: `未知槽位 ${unknownSlot}` };
  }

  // 表演是用户/智能体的主动关注：先把背对状态转回来再执行
  options.wake?.();

  const env: PetDirectiveEnv = {
    controller: options.controllerRef.current as PetDirectiveController | null,
    showLine: options.showLine,
    stage: options.stage ?? null,
    propPlan: ctx.propPlan,
    isCancelled: () => ctx.cancelled,
  };
  if (command.kind !== 'sequence') return executePetDirective(command, env);

  const handle = startPetSequence(command, {
    execute: (action) => executePetDirective(action, env),
  });
  ctx.active.current = handle;
  try {
    return await handle.done;
  } finally {
    if (ctx.active.current === handle) ctx.active.current = null;
  }
}

/**
 * v6.3 M1/M2：桌宠窗订阅表演指令 → 执行 → 回执。
 *
 * 常驻订阅只建立一次；开关/睡眠/勿扰与控制器都走 ref 读最新值。
 * M2：sequence 运行中门控变化会中断并回 aborted。
 */
export function usePetDirective(options: PetDirectiveOptions): void {
  const bridge = options.bridge === undefined ? getPetBridge() : options.bridge;
  const latest = React.useRef(options);
  latest.current = options;
  const active = React.useRef<PetSequenceHandle | null>(null);
  const activeRequest = React.useRef<RunContext | null>(null);
  const planRef = React.useRef<readonly PetStagePropPlacement[]>([]);
  const propPlan = React.useMemo<PetPropPlanBridge>(
    () => ({
      get: () => planRef.current,
      commit: (plan) => {
        planRef.current = plan;
        const controller = latest.current.controllerRef.current as PetDirectiveController | null;
        // v6.9.1：走分槽接口，收起本指令计划时不影响 presence/剧本的场景组
        if (controller?.syncStageScene) controller.syncStageScene('directive', plan);
        else controller?.syncStageProps?.(plan);
      },
    }),
    [],
  );

  React.useEffect(() => {
    if (!bridge || typeof bridge.onDirective !== 'function') return;
    return bridge.onDirective((raw) => {
      const startedAt = Date.now();
      const parsed = petPerformanceRequestSchema.safeParse(raw);
      const requestId = parsed.success ? parsed.data.requestId : readRequestId(raw);
      const finish = async (): Promise<void> => {
        const ctx: RunContext = { propPlan, active, cancelled: false };
        activeRequest.current = ctx;
        const outcome: PetDirectiveOutcome = parsed.success
          ? await runDirective(latest.current, parsed.data, ctx)
          : { ok: false, reason: 'unknown_capability', detail: '指令格式非法' };
        if (activeRequest.current === ctx) activeRequest.current = null;
        const finishedAt = Date.now();
        const receipt: PetPerformanceReceipt = outcome.ok
          ? {
              requestId,
              status: 'completed',
              ok: true,
              startedAt,
              finishedAt,
              ...(outcome.skipped ? { skipped: outcome.skipped } : {}),
            }
          : {
              requestId,
              status: outcome.status ?? 'rejected',
              ok: false,
              startedAt,
              finishedAt,
              reason: outcome.reason,
              detail: outcome.detail,
              ...(outcome.missing?.length ? { missing: outcome.missing } : {}),
              ...(outcome.skipped ? { skipped: outcome.skipped } : {}),
            };
        try {
          bridge.reportDirectiveReceipt?.(receipt);
        } catch {
          // 窗口正在关闭：回执发不出去，主进程按超时收尾
        }
      };
      void finish();
    });
  }, [bridge, propPlan]);

  // v6.3 M3b：导演台「停止」→ 中断当前 sequence（回执 aborted/cancelled）
  React.useEffect(() => {
    if (!bridge || typeof bridge.onDirectiveCancel !== 'function') return;
    return bridge.onDirectiveCancel(() => {
      if (activeRequest.current) activeRequest.current.cancelled = true;
      active.current?.abort('cancelled', '用户停止了试演');
    });
  }, [bridge]);

  // v6.3 M2：sequence 运行中进入安静/睡眠/勿扰 → 中断并回 aborted
  React.useEffect(() => {
    if (!activeRequest.current) return;
    if (options.quiet) {
      activeRequest.current.cancelled = true;
      active.current?.abort('quiet', '安静模式开启');
    } else if (options.sleeping) {
      activeRequest.current.cancelled = true;
      active.current?.abort('sleeping', '她正在睡觉');
    } else if (options.dnd) {
      activeRequest.current.cancelled = true;
      active.current?.abort('dnd', '勿扰时段');
    }
  }, [options.quiet, options.sleeping, options.dnd]);
}
