/**
 * v5.6 在场信号采样器（Tier 1，无原生依赖）。
 *
 * 只读取全局光标位置与系统空闲秒数，产出聚合样本；不记录坐标历史、键值、
 * 窗口标题或屏幕内容。禁用时由调用方 stop()，不保留定时器。
 */
import type { PetActivitySample } from '@wbfm/shared/pet';
import type { CursorPoint } from '../pet-window';

/** 4Hz：足够表达在场节奏，又不会让主进程空转 */
export const PET_ACTIVITY_POLL_MS = 250;
/** 单样本鼠标速率上限（DIP/秒），防止瞬移/多屏切换产生尖峰 */
export const PET_ACTIVITY_MAX_RATE = 5000;

export interface PetActivityDeps {
  getCursor: () => CursorPoint;
  getIdleSeconds: () => number;
  isLocked?: () => boolean;
  /** v5.7：键入聚合快照；缺省视为无键入 */
  getTyping?: () => { keysPerMin: number; typing: boolean };
  now?: () => number;
  setInterval?: typeof setInterval;
  clearInterval?: typeof clearInterval;
  onSample: (sample: PetActivitySample) => void;
}

/** 采样依赖运行在定时器里：任何 Electron API 异常都必须降级，不能冒泡到主进程 */
function readIdleSeconds(deps: PetActivityDeps): number {
  try {
    return Math.max(0, deps.getIdleSeconds());
  } catch {
    return 0;
  }
}

function readLocked(deps: PetActivityDeps): boolean {
  try {
    return deps.isLocked?.() ?? false;
  } catch {
    return false;
  }
}

function readTyping(deps: PetActivityDeps): { keysPerMin: number; typing: boolean } {
  try {
    return deps.getTyping?.() ?? { keysPerMin: 0, typing: false };
  } catch {
    return { keysPerMin: 0, typing: false };
  }
}

export class PetActivitySampler {
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastCursor: CursorPoint | null = null;
  private lastAt = 0;

  constructor(private readonly deps: PetActivityDeps) {}

  isRunning(): boolean {
    return this.timer !== null;
  }

  start(): void {
    if (this.timer !== null) return;
    this.lastCursor = null;
    this.lastAt = this.now();
    const setter = this.deps.setInterval ?? setInterval;
    this.timer = setter(() => this.tick(), PET_ACTIVITY_POLL_MS);
  }

  stop(): void {
    if (this.timer === null) return;
    const clearer = this.deps.clearInterval ?? clearInterval;
    clearer(this.timer);
    this.timer = null;
    this.lastCursor = null;
  }

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  private tick(): void {
    const at = this.now();
    const cursor = this.deps.getCursor();
    const elapsedSeconds = Math.max(1, at - this.lastAt) / 1000;
    const distance = this.lastCursor
      ? Math.hypot(cursor.x - this.lastCursor.x, cursor.y - this.lastCursor.y)
      : 0;
    const mousePxPerSec = Math.min(PET_ACTIVITY_MAX_RATE, distance / elapsedSeconds);
    this.lastCursor = cursor;
    this.lastAt = at;
    const typing = readTyping(this.deps);
    this.deps.onSample({
      at,
      mousePxPerSec,
      idleSeconds: readIdleSeconds(this.deps),
      locked: readLocked(this.deps),
      keysPerMin: Math.max(0, Math.min(600, typing.keysPerMin)),
      typing: typing.typing === true,
    });
  }
}
