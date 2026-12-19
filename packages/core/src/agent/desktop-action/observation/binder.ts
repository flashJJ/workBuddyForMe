import type { ToolResult } from '../../../tools/types';
import { isDesktopWriteTool } from '../../../governance/policy';
import type { TaskLoopDesktopTarget } from '../types';
import {
  deriveDesktopTargetFromObservation,
  mergeDesktopObservation,
  snapshotFromDesktopObservation,
  type DesktopObservationSnapshot,
  type DerivedDesktopTarget,
} from './observation-binding';

/**
 * TaskLoop 内的观察快照持有者：只记录真实只读观察结果，写动作执行后清空（避免复用旧目标）。
 * 单实例仅存在于单次任务循环闭包内，不跨 run 共享。
 */
export class DesktopObservationBinder {
  private snapshot: DesktopObservationSnapshot | null = null;

  record(result: ToolResult, now?: number): void {
    if (!result.ok || !result.desktopObservation) return;
    const next = snapshotFromDesktopObservation(result.desktopObservation, now ?? Date.now());
    this.snapshot = mergeDesktopObservation(this.snapshot, next);
  }

  clear(): void {
    this.snapshot = null;
  }

  derive(input: {
    toolName: string;
    rawArgs: unknown;
    runId: string;
    now?: number;
  }): DerivedDesktopTarget | null {
    return deriveDesktopTargetFromObservation({
      ...input,
      observation: this.snapshot,
    });
  }
}

/** TaskLoop：显式服务端 desktopTarget 优先；否则从最近观察 + 当前参数绑定派生（缺失即 fail-closed） */
export function resolveTaskLoopDesktopTarget(
  binder: DesktopObservationBinder,
  explicit: TaskLoopDesktopTarget | undefined,
  input: { toolName: string; args: unknown; runId: string },
): TaskLoopDesktopTarget | undefined {
  if (explicit) return explicit;
  const derived = binder.derive({
    toolName: input.toolName,
    rawArgs: input.args,
    runId: input.runId,
  });
  if (!derived) return undefined;
  return {
    targetId: derived.targetId,
    generation: derived.generation,
    source: derived.source,
    providerIdentity: derived.providerIdentity,
  };
}

/** TaskLoop：只记录成功只读观察；桌面写执行后清空旧观察快照，避免复用陈旧目标 */
export function updateTaskLoopObservation(
  binder: DesktopObservationBinder,
  toolName: string,
  result: ToolResult,
): void {
  if (isDesktopWriteTool(toolName)) binder.clear();
  else binder.record(result);
}
