import {
  createDesktopActionReadOnlyPorts,
  createPetTaskPerformancePort,
  createTaskPerformanceOrchestrator,
  setDesktopActionRuntime,
  type DesktopActionRuntime,
  type TaskPerformanceFeedbackOrchestrator,
} from '@wbfm/core/agent';
import {
  computerChannel,
  computerObservationProvider,
  createDesktopActionDispatch,
} from '@wbfm/core/tools';
import {
  AttemptGrantStore,
  type DesktopRunControlRegistry,
  type RedeemRecheck,
  type ServiceDeps,
} from '@wbfm/core/services';
import { isServerDerivedDesktopTarget, isServerDerivedDesktopTicket } from '@wbfm/core/governance';
import type { SpatialTargetRegistry, TaskCancelSource } from '@wbfm/shared/schemas';
import {
  getActionTicketStore,
  setActionTicketRedeemRecheck,
} from '../internal';

/**
 * v7.10 Task 4/5：web 容器级桌面动作运行时装配（唯一实例，单进程本地应用）。
 * - 只读端口复用共享 computerChannel 与 computerObservationProvider.registry；
 * - 真实写 dispatch 走 ComputerChannelClient.dispatchWrite（带一次性票头 + canonical body）；
 * - 在线 redeem 复核先验证目标仍登记且 verified、再验证 run 未停止且 stopEpoch/runGeneration 未变；
 *   未注册时 internal redeem 保持 fail-closed；
 * - 不新增持久化/密钥落盘；测试可 reset 清理全局引用。
 */
const WEB_DESKTOP_RUNTIME_GLOBAL_KEY = '__WBFM_WEB_DESKTOP_ACTION_RUNTIME__' as const;
const WEB_DESKTOP_RUN_CONTROL_GLOBAL_KEY = '__WBFM_WEB_DESKTOP_ACTION_RUN_CONTROL__' as const;
interface WebDesktopActionHolder {
  [WEB_DESKTOP_RUNTIME_GLOBAL_KEY]?: DesktopActionRuntime | null;
  [WEB_DESKTOP_RUN_CONTROL_GLOBAL_KEY]?: DesktopRunControlRegistry | null;
}
function webDesktopActionHolder(): WebDesktopActionHolder {
  return globalThis as WebDesktopActionHolder;
}

export interface DesktopActionRedeemRecheckInput {
  registry: Pick<SpatialTargetRegistry, 'get'> | null;
  /** v7.10 Task 5/P2-4：运行控制代际（必需；null 或未登记 runId 一律 fail-closed） */
  runControl: Pick<DesktopRunControlRegistry, 'checkTicket'> | null;
  now?: () => number;
}

export function createDesktopActionRedeemRecheck(
  input: DesktopActionRedeemRecheckInput,
): RedeemRecheck {
  const now = input.now ?? Date.now;
  return (ticket) => {
    if (!input.registry) return { ok: false, reasonCode: 'RECHECK_FAILED' };
    if (!input.runControl) return { ok: false, reasonCode: 'RUN_NOT_REGISTERED' };
    const runCheck = input.runControl.checkTicket({
      runId: ticket.runId,
      runGeneration: ticket.runGeneration,
      stopEpoch: ticket.stopEpoch,
    });
    if (!runCheck.ok) return { ok: false, reasonCode: runCheck.reasonCode };
    const target = input.registry.get(ticket.targetId, ticket.observationGeneration, now());
    if (!target) {
      if (
        isServerDerivedDesktopTicket({
          route: ticket.route,
          targetId: ticket.targetId,
          observationGeneration: ticket.observationGeneration,
        })
      ) {
        return { ok: true };
      }
      return { ok: false, reasonCode: 'TARGET_STALE' };
    }
    if (target.verificationState !== 'verified') return { ok: false, reasonCode: 'TARGET_STALE' };
    return { ok: true };
  };
}

export function getWebDesktopActionRuntime(options?: {
  runControl?: DesktopRunControlRegistry | null;
  /** v7.71 U5-2：服务端角色反馈编排器（仅消费可信生命周期、发非写通道 Intent） */
  performance?: TaskPerformanceFeedbackOrchestrator | null;
}): DesktopActionRuntime {
  if (options?.runControl !== undefined) {
    webDesktopActionHolder()[WEB_DESKTOP_RUN_CONTROL_GLOBAL_KEY] = options.runControl;
  }
  // v7.10 P2-4：每次从 holder 动态读取 runControl（不在构造期快照）；缺失/未登记 runId fail-closed
  setActionTicketRedeemRecheck(
    createDesktopActionRedeemRecheck({
      registry: computerObservationProvider.registry,
      runControl: {
        checkTicket: (ticketInput) => {
          const current = webDesktopActionHolder()[WEB_DESKTOP_RUN_CONTROL_GLOBAL_KEY];
          if (!current) return { ok: false, reasonCode: 'RUN_NOT_REGISTERED' };
          return current.checkTicket(ticketInput);
        },
      },
    }),
  );
  const existing = webDesktopActionHolder()[WEB_DESKTOP_RUNTIME_GLOBAL_KEY];
  if (existing) {
    if (options?.performance !== undefined) {
      existing.performance = options.performance ?? undefined;
    }
    return existing;
  }
  const attemptGrants = new AttemptGrantStore();
  const ticketStore = getActionTicketStore();
  const ports = createDesktopActionReadOnlyPorts({
    channel: computerChannel,
    registry: computerObservationProvider.registry,
    // 真实只读验证含 PowerShell windowList 与冷启动应用窗口出现，默认 2s 易误报 VERIFY_TIMEOUT
    verifierTimeoutMs: 8_000,
  });
  const dispatch = createDesktopActionDispatch({ channel: computerChannel });
  const spatialRevalidate = ports.revalidateTarget;
  const revalidateTarget: NonNullable<DesktopActionRuntime['revalidateTarget']> = async (input) => {
    if (
      isServerDerivedDesktopTarget({
        toolName: input.context.toolName,
        targetId: input.context.targetId,
        observationGeneration: input.context.observationGeneration,
        normalizedArgs: input.normalized.normalized,
      })
    ) {
      return { ok: true };
    }
    return spatialRevalidate(input);
  };
  const built: DesktopActionRuntime = {
    attemptGrants,
    ticketStore,
    revalidateTarget,
    verifier: ports.verifier,
    dispatch,
    // v7.10 Task 5：task/chat/flow/subagent 统一 runControl 代际（已登记 run 必须活跃且代际匹配）
    getRunState: ({ runId, runGeneration }) => {
      const state = webDesktopActionHolder()[WEB_DESKTOP_RUN_CONTROL_GLOBAL_KEY]?.get(runId);
      if (!state) return null;
      return {
        stopped: state.stopped || state.runGeneration !== runGeneration,
        stopEpoch: state.stopEpoch,
        runGeneration: state.runGeneration,
      };
    },
    ...(options?.performance ? { performance: options.performance } : {}),
  };
  webDesktopActionHolder()[WEB_DESKTOP_RUNTIME_GLOBAL_KEY] = built;
  setDesktopActionRuntime(built);
  return built;
}

/** run 终态清理：按 runId(+runGeneration) 取消未用票并清理未提交 AttemptGrant（只影响自身代际） */
export function cancelWebDesktopActionRun(runId: string, runGeneration?: number): void {
  try {
    getActionTicketStore().cancelRun(runId, runGeneration);
  } catch {
    // 清理失败不阻断终态
  }
  try {
    webDesktopActionHolder()[WEB_DESKTOP_RUNTIME_GLOBAL_KEY]?.attemptGrants.cleanupRun(runId, runGeneration);
  } catch {
    // 清理失败不阻断终态
  }
}

/** v7.71 U5-2：角色反馈停止钩子入参（runId 缺省表示全部停止） */
export interface TaskPerformanceStopHookInput {
  runId?: string;
  runGeneration?: number;
  reason: string;
  source?: TaskCancelSource;
}

/**
 * v7.71 U5-2：web 容器级角色反馈闭环装配（单进程单实例）。
 * 与 v7.10 唯一执行链共享同一 desktopRunControl 代际：停止监听同步取消演出会话，
 * 只发非写通道 Intent（pet 表演桥），不新增执行/票据/路由/凭证入口。
 */
export function wireDesktopPerformance(
  deps: ServiceDeps,
  runControl: DesktopRunControlRegistry,
): {
  orchestrator: TaskPerformanceFeedbackOrchestrator;
  stopPerformance: (input: TaskPerformanceStopHookInput) => void;
} {
  const orchestrator = createTaskPerformanceOrchestrator({
    port: createPetTaskPerformancePort(deps),
    runControl,
  });
  orchestrator.attachRunControl(runControl);
  getWebDesktopActionRuntime({ runControl, performance: orchestrator });
  const stopPerformance = (input: TaskPerformanceStopHookInput): void => {
    try {
      const source = input.source ?? (input.runId ? 'run-cancel' : 'emergency-stop');
      if (input.runId) {
        orchestrator.stopRun(input.runId, {
          source,
          reason: input.reason,
          ...(input.runGeneration !== undefined ? { runGeneration: input.runGeneration } : {}),
        });
      } else {
        orchestrator.stopAll({ source, reason: input.reason });
      }
    } catch {
      // 演出停止失败不阻断停止根路径
    }
  };
  return { orchestrator, stopPerformance };
}

export function resetWebDesktopActionForTest(): void {
  const holder = webDesktopActionHolder();
  holder[WEB_DESKTOP_RUNTIME_GLOBAL_KEY] = null;
  holder[WEB_DESKTOP_RUN_CONTROL_GLOBAL_KEY] = null;
  setDesktopActionRuntime(null);
  setActionTicketRedeemRecheck(null);
}
