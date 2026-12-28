/** v7.67 M2：ObservationContext 信号构建（电源/隐私/用户暂停/敏感应用/全屏；会议与低电量不伪造）。 */
import type {
  ObservationContext,
  ObservationForegroundProbe,
  ObservationRect,
} from './contracts';

/** 系统空闲 ≥5 分钟跳过定时轮次（不记拒绝审计） */
export const OBSERVATION_IDLE_SKIP_SEC = 300;

/** 内置敏感进程名黑名单（小写、无 .exe；仅内存比较，不存窗口标题/路径） */
export const SENSITIVE_PROCESS_NAMES: readonly string[] = [
  'keepass', 'keepassxc', 'keepass64', '1password', 'bitwarden', 'lastpass',
  'dashlane', 'enpass', 'roboform', 'nordpass', 'credentialui', 'logonui',
];

export interface ObservationPowerMonitorLike {
  on(channel: string, listener: () => void): unknown;
  off(channel: string, listener: () => void): unknown;
  getSystemIdleTime(): number;
}

export interface ObservationPowerState {
  locked: boolean;
  sleeping: boolean;
}

export interface ObservationPowerTracker {
  attach(): void;
  detach(): void;
  state(): ObservationPowerState;
}

/** 仅在武装期间监听锁屏/休眠事件；拆卸时复位，避免拆装期间漏事件导致陈旧暂停。 */
export function createObservationPowerTracker(
  monitor: ObservationPowerMonitorLike,
): ObservationPowerTracker {
  let locked = false;
  let sleeping = false;
  let attached = false;
  const onLock = (): void => { locked = true; };
  const onUnlock = (): void => { locked = false; };
  const onSuspend = (): void => { sleeping = true; };
  const onResume = (): void => { sleeping = false; };

  return {
    attach() {
      if (attached) return;
      attached = true;
      monitor.on('lock-screen', onLock);
      monitor.on('unlock-screen', onUnlock);
      monitor.on('suspend', onSuspend);
      monitor.on('resume', onResume);
    },
    detach() {
      if (!attached) return;
      attached = false;
      monitor.off('lock-screen', onLock);
      monitor.off('unlock-screen', onUnlock);
      monitor.off('suspend', onSuspend);
      monitor.off('resume', onResume);
      locked = false;
      sleeping = false;
    },
    state: () => ({ locked, sleeping }),
  };
}

/** 进程名归一化：小写、去路径、去 .exe，最长 40 字符（不含标题） */
export function normalizeProcessName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const base = raw.trim().toLowerCase().replace(/^.*[\\/]/, '');
  const withoutExt = base.endsWith('.exe') ? base.slice(0, -4) : base;
  return withoutExt.slice(0, 40);
}

export function isSensitiveProcess(
  processName: unknown,
  extra?: readonly string[],
): boolean {
  const name = normalizeProcessName(processName);
  if (!name) return false;
  const extras = (extra ?? []).map(normalizeProcessName).filter((item) => item.length > 0);
  return [...SENSITIVE_PROCESS_NAMES, ...extras].some(
    (item) => name === item || name.startsWith(item),
  );
}

/** 按前台窗口物理矩形中心命中其所在显示器；无法命中时回退光标所在显示器。 */
export function selectDisplayForForeground<T extends { boundsPhysical: ObservationRect }>(
  displays: readonly T[],
  foregroundRect: ObservationRect,
  fallback: T | null,
): T | null {
  const cx = foregroundRect.x + foregroundRect.width / 2;
  const cy = foregroundRect.y + foregroundRect.height / 2;
  if (Number.isFinite(cx) && Number.isFinite(cy)) {
    const hit = displays.find((item) => {
      const bounds = item.boundsPhysical;
      return cx >= bounds.x && cx <= bounds.x + bounds.width &&
        cy >= bounds.y && cy <= bounds.y + bounds.height;
    });
    if (hit) return hit;
  }
  return fallback;
}

/** 前台窗口物理矩形是否覆盖显示器工作区（容差 2px） */
export function isRectCovering(
  inner: ObservationRect,
  outer: ObservationRect,
  tolerance = 2,
): boolean {
  const values = [inner.x, inner.y, inner.width, inner.height,
    outer.x, outer.y, outer.width, outer.height];
  if (!values.every((value) => typeof value === 'number' && Number.isFinite(value))) {
    return false;
  }
  if (inner.width <= 0 || inner.height <= 0 || outer.width <= 0 || outer.height <= 0) {
    return false;
  }
  return inner.x <= outer.x + tolerance &&
    inner.y <= outer.y + tolerance &&
    inner.x + inner.width >= outer.x + outer.width - tolerance &&
    inner.y + inner.height >= outer.y + outer.height - tolerance;
}

export interface ObservationContextSnapshot {
  context: ObservationContext;
  fullscreenKnown: boolean;
}

/**
 * 构建暂停上下文：
 * - locked/sleeping 来自 powerMonitor；privacy/userPaused 来自运行态与设置；
 * - fullscreen/sensitiveApp 来自只读前台探针（探针缺失时 fullscreen 未知，由调用方保守跳过）；
 * - meeting / lowBattery 无可靠来源，不置位（诚实边界）。
 */
export function buildObservationContext(input: {
  power: ObservationPowerState;
  privacy: boolean;
  userPaused: boolean;
  foreground: ObservationForegroundProbe | null;
  sensitiveProcessNames?: readonly string[];
}): ObservationContextSnapshot {
  const fg = input.foreground;
  const fullscreenKnown = Boolean(fg && fg.workAreaPhysical);
  // 最大化窗口通常只覆盖工作区（不含任务栏区）；真全屏需同时覆盖显示器完整边界
  const coversWorkArea = fullscreenKnown && fg ? isRectCovering(fg.rect, fg.workAreaPhysical) : false;
  const coversDisplay = fg?.boundsPhysical ? isRectCovering(fg.rect, fg.boundsPhysical) : true;
  const fullscreen = fullscreenKnown && fg ? coversWorkArea && coversDisplay : undefined;
  const sensitiveApp = Boolean(fg && isSensitiveProcess(fg.processName, input.sensitiveProcessNames));
  const context: ObservationContext = {
    ...(input.power.locked ? { locked: true } : {}),
    ...(input.power.sleeping ? { sleeping: true } : {}),
    ...(fullscreenKnown && fullscreen ? { fullscreen: true } : {}),
    ...(input.privacy ? { privacy: true } : {}),
    ...(input.userPaused ? { userPaused: true } : {}),
    ...(sensitiveApp ? { sensitiveApp: true } : {}),
  };
  return { context, fullscreenKnown };
}

/** 仅取应用标签（归一化进程名）作元数据兜底；不携带窗口标题 */
export function foregroundAppLabel(foreground: ObservationForegroundProbe | null): string | undefined {
  const label = normalizeProcessName(foreground?.processName);
  return label || undefined;
}
