/**
 * v7.71 U5-2：desktop 关窗/舞台互斥/本地急停的统一停止通知（同步本地停止 + 非阻塞 HTTP stop-all）。
 * 仅复用既有本地停止/HTTP 根路径，不新增 stopEpoch/停止入口。
 */
import type { ManagedServer } from '../server-manager';
import { requestServerStopAll } from '../global-shortcuts';

export interface EmergencyStopTargets {
  pet?: () => { emergencyStopRoaming(): void; cancelDirective(): unknown } | null;
  computer?: () => { emergencyStopInputs(): unknown } | null;
}

export function runLocalEmergencyStop(targets: EmergencyStopTargets): void {
  try {
    const pet = targets.pet?.();
    pet?.emergencyStopRoaming();
    pet?.cancelDirective();
    targets.computer?.()?.emergencyStopInputs();
  } catch {
    // 本地停止失败不阻断 HTTP 停播
  }
}

export function createStageStopActiveRuns(
  input: EmergencyStopTargets & { getManagedServer: () => ManagedServer | null },
): () => void {
  return () => {
    runLocalEmergencyStop(input);
    void requestServerStopAll(input.getManagedServer()).catch(() => undefined);
  };
}
