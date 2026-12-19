import {
  createDesktopActionReadOnlyPorts,
  setDesktopActionRuntime,
  type DesktopActionRuntime,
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
} from '@wbfm/core/services';
import type { SpatialTargetRegistry } from '@wbfm/shared/schemas';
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
let runtime: DesktopActionRuntime | null = null;
let runControlRef: DesktopRunControlRegistry | null = null;

export interface DesktopActionRedeemRecheckInput {
  registry: Pick<SpatialTargetRegistry, 'get'> | null;
  /** v7.10 Task 5：运行控制代际（stop/stopAll/急停推进 stopEpoch）；缺省仅校验目标 */
  runControl?: Pick<DesktopRunControlRegistry, 'checkTicket'> | null;
  now?: () => number;
}

export function createDesktopActionRedeemRecheck(
  input: DesktopActionRedeemRecheckInput,
): RedeemRecheck {
  const now = input.now ?? Date.now;
  return (ticket) => {
    if (!input.registry) return { ok: false, reasonCode: 'RECHECK_FAILED' };
    const runCheck = input.runControl?.checkTicket({
      runId: ticket.runId,
      runGeneration: ticket.runGeneration,
      stopEpoch: ticket.stopEpoch,
    });
    if (runCheck && !runCheck.ok) return { ok: false, reasonCode: runCheck.reasonCode };
    const target = input.registry.get(ticket.targetId, ticket.observationGeneration, now());
    if (!target) return { ok: false, reasonCode: 'TARGET_STALE' };
    if (target.verificationState !== 'verified') return { ok: false, reasonCode: 'TARGET_STALE' };
    return { ok: true };
  };
}

export function getWebDesktopActionRuntime(options?: {
  runControl?: DesktopRunControlRegistry | null;
}): DesktopActionRuntime {
  if (options?.runControl !== undefined) runControlRef = options.runControl;
  if (runtime) return runtime;
  const attemptGrants = new AttemptGrantStore();
  const ticketStore = getActionTicketStore();
  const ports = createDesktopActionReadOnlyPorts({
    channel: computerChannel,
    registry: computerObservationProvider.registry,
  });
  const dispatch = createDesktopActionDispatch({ channel: computerChannel });
  runtime = {
    attemptGrants,
    ticketStore,
    revalidateTarget: ports.revalidateTarget,
    verifier: ports.verifier,
    dispatch,
    // v7.10 Task 5：task/chat/flow/subagent 统一 runControl 代际（已登记 run 必须活跃且代际匹配）
    getRunState: ({ runId, runGeneration }) => {
      const state = runControlRef?.get(runId);
      if (!state) return null;
      return {
        stopped: state.stopped || state.runGeneration !== runGeneration,
        stopEpoch: state.stopEpoch,
        runGeneration: state.runGeneration,
      };
    },
  };
  setDesktopActionRuntime(runtime);
  setActionTicketRedeemRecheck(
    createDesktopActionRedeemRecheck({
      registry: computerObservationProvider.registry,
      runControl: runControlRef,
    }),
  );
  return runtime;
}

/** run 终态清理：按 runId(+runGeneration) 取消未用票并清理未提交 AttemptGrant（只影响自身代际） */
export function cancelWebDesktopActionRun(runId: string, runGeneration?: number): void {
  try {
    getActionTicketStore().cancelRun(runId, runGeneration);
  } catch {
    // 清理失败不阻断终态
  }
  try {
    runtime?.attemptGrants.cleanupRun(runId, runGeneration);
  } catch {
    // 清理失败不阻断终态
  }
}

export function resetWebDesktopActionForTest(): void {
  runtime = null;
  runControlRef = null;
  setDesktopActionRuntime(null);
  setActionTicketRedeemRecheck(null);
}
