/** sandbox 宿主管理器纯辅助（状态补丁/模式解析/等待），拆出以控文件行数。 */
import type { SandboxEffectiveMode, SandboxStatus } from '@wbfm/shared/schemas';
import { detectSandboxMode } from '../sandbox-probe';

export function resolveManagerMode(
  optionMode: SandboxEffectiveMode | undefined,
  _currentDegradedReason: string | null,
): { mode: SandboxEffectiveMode; degradedReason: string | null } {
  if (optionMode) return { mode: optionMode, degradedReason: null };
  const detection = detectSandboxMode();
  return { mode: detection.mode, degradedReason: detection.reason };
}

export function runningModePatch(
  mode: SandboxEffectiveMode,
  currentDegradedReason: string | null,
): Pick<SandboxStatus, 'state' | 'mode' | 'degraded' | 'degradedReason'> {
  return {
    state: 'running',
    mode,
    degraded: mode !== 'appcontainer',
    degradedReason: mode === 'appcontainer' ? null : (currentDegradedReason ?? mode),
  };
}

export function exitPatch(
  guard: { record(): { restarts: number; exhausted: boolean } },
  restartWindowMs: number,
): Partial<SandboxStatus> {
  const { restarts: count, exhausted } = guard.record();
  if (exhausted) {
    return {
      state: 'unavailable',
      restarts: count,
      lastError: `宿主在 ${restartWindowMs}ms 内退出 ${count} 次`,
    };
  }
  return { state: 'stopped', restarts: count, hostId: null, pid: null };
}

export function drainHostStdout(
  buffer: string,
  chunk: string,
  onLine: (line: string) => void,
): string {
  const combined = buffer + chunk;
  let start = 0;
  let index = combined.indexOf('\n');
  while (index >= 0) {
    const line = combined.slice(start, index);
    if (line.trim()) onLine(line);
    start = index + 1;
    index = combined.indexOf('\n', start);
  }
  return combined.slice(start);
}

export async function waitForRunningHost(
  getState: () => SandboxStatus['state'],
  deadline: number,
): Promise<void> {
  while (getState() === 'starting' && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/** 宿主空闲/超时重置定时器：新任务启动或关闭时统一清理，避免误杀运行中的任务 */
export function createHostTimers() {
  let idle: ReturnType<typeof setTimeout> | null = null;
  let reset: ReturnType<typeof setTimeout> | null = null;
  const clearIdle = () => {
    if (idle) clearTimeout(idle);
    idle = null;
  };
  const clearReset = () => {
    if (reset) clearTimeout(reset);
    reset = null;
  };
  return {
    armIdle(ms: number, onFire: () => void) {
      clearIdle();
      idle = setTimeout(onFire, ms);
      idle.unref?.();
    },
    armReset(ms: number, onFire: () => void) {
      clearReset();
      reset = setTimeout(onFire, ms);
      reset.unref?.();
    },
    clearAll() {
      clearIdle();
      clearReset();
    },
  };
}
