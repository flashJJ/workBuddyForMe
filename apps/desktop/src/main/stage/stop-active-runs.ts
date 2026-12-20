/**
 * v7.71 U5-2：desktop 关窗/舞台互斥/本地急停的统一停止通知（同步本地停止 + 非阻塞 HTTP stop-all）。
 * 仅复用既有本地停止/HTTP 根路径，不新增 stopEpoch/停止入口；本地输入队列停止最先执行且互不阻断。
 */
import type { ManagedServer } from '../server-manager';
import { requestServerStopAll } from '../global-shortcuts';

export interface EmergencyStopTargets {
  pet?: () => { emergencyStopRoaming(): void; cancelDirective(): unknown } | null;
  computer?: () => { emergencyStopInputs(): unknown } | null;
}

export function runLocalEmergencyStop(targets: EmergencyStopTargets): void {
  // 先同步停止本地输入队列（递增本地 stop epoch / 拒绝排队与延迟输入），失败不跳过后续停止。
  try { targets.computer?.()?.emergencyStopInputs(); } catch { /* 输入队列停止失败不阻断其余本地停止 */ }
  let pet: { emergencyStopRoaming(): void; cancelDirective(): unknown } | null = null;
  try { pet = targets.pet?.() ?? null; } catch { pet = null; }
  try { pet?.emergencyStopRoaming(); } catch { /* 漫游停止失败不阻断指令取消 */ }
  try { pet?.cancelDirective(); } catch { /* 指令取消失败不阻断 HTTP 停播 */ }
}

export function createStageStopActiveRuns(
  input: EmergencyStopTargets & { getManagedServer: () => ManagedServer | null },
): (reason: 'stage-mutex' | 'close') => void {
  return (reason) => {
    runLocalEmergencyStop(input);
    void requestServerStopAll(input.getManagedServer(), reason).catch(() => undefined);
  };
}
