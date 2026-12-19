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
import { AttemptGrantStore, type RedeemRecheck } from '@wbfm/core/services';
import type { SpatialTargetRegistry } from '@wbfm/shared/schemas';
import {
  getActionTicketStore,
  setActionTicketRedeemRecheck,
} from '../internal';

/**
 * v7.10 Task 4：web 容器级桌面动作运行时装配（唯一实例，单进程本地应用）。
 * - 只读端口复用共享 computerChannel 与 computerObservationProvider.registry；
 * - 真实写 dispatch 走 ComputerChannelClient.dispatchWrite（带一次性票头 + canonical body）；
 * - 在线 redeem 复核先验证目标仍登记且 verified；未注册时 internal redeem 保持 fail-closed；
 * - 不新增持久化/密钥落盘；测试可 reset 清理全局引用。
 */
let runtime: DesktopActionRuntime | null = null;

export function createDesktopActionRedeemRecheck(input: {
  registry: Pick<SpatialTargetRegistry, 'get'> | null;
  now?: () => number;
}): RedeemRecheck {
  const now = input.now ?? Date.now;
  return (ticket) => {
    if (!input.registry) return { ok: false, reasonCode: 'RECHECK_FAILED' };
    const target = input.registry.get(ticket.targetId, ticket.observationGeneration, now());
    if (!target) return { ok: false, reasonCode: 'TARGET_STALE' };
    if (target.verificationState !== 'verified') return { ok: false, reasonCode: 'TARGET_STALE' };
    return { ok: true };
  };
}

export function getWebDesktopActionRuntime(): DesktopActionRuntime {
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
  };
  setDesktopActionRuntime(runtime);
  setActionTicketRedeemRecheck(
    createDesktopActionRedeemRecheck({ registry: computerObservationProvider.registry }),
  );
  return runtime;
}

/** run 终态清理：取消未用票并按 runId 清理未提交 AttemptGrant（只影响该 runId 范围） */
export function cancelWebDesktopActionRun(runId: string): void {
  try {
    getActionTicketStore().cancelRun(runId);
  } catch {
    // 清理失败不阻断终态
  }
  try {
    runtime?.attemptGrants.cleanupRun(runId);
  } catch {
    // 清理失败不阻断终态
  }
}

export function resetWebDesktopActionForTest(): void {
  runtime = null;
  setDesktopActionRuntime(null);
  setActionTicketRedeemRecheck(null);
}
