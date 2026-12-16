import { screen, type Display } from 'electron';
import type { DisplayGeometry, DisplayGeometrySnapshot } from '@wbfm/shared/schemas';

/** Electron 适配：只在启动、显示事件和显式请求时读取，不轮询。 */
export interface DisplayGeometryAdapterOptions {
  now?: () => number;
  screenApi?: typeof screen;
}

export function toDisplayGeometry(
  display: Display,
  geometryVersion: number,
  observedAt: number,
  api: Pick<typeof screen, 'dipToScreenRect'> = screen,
): DisplayGeometry {
  const scaleFactor = display.scaleFactor;
  // 使用 Electron 的 rect 转换处理负原点/混合 DPI；真实 rect 往返可能有 1–2 DIP 取整增量。
  const physical = api.dipToScreenRect(null, display.bounds);
  const physicalWork = api.dipToScreenRect(null, display.workArea);
  return {
    displayId: String(display.id),
    geometryVersion,
    scaleFactor,
    boundsPhysical: physical,
    workAreaPhysical: physicalWork,
    // DIP 原点与尺寸必须直接采用 Electron，不能由物理全局原点统除 scale 推导。
    boundsDip: { x: display.bounds.x, y: display.bounds.y, width: display.bounds.width, height: display.bounds.height },
    isPrimary: false,
    observedAt,
  };
}

export class DisplayGeometryRegistry {
  private version = 0;
  private snapshot: DisplayGeometrySnapshot | null = null;
  private disposed = false;
  private refreshTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly listeners = new Set<() => void>();
  private readonly now: () => number;
  private readonly api: typeof screen;
  private readonly onChange = (): void => this.scheduleRefresh();

  constructor(options: DisplayGeometryAdapterOptions = {}) {
    this.now = options.now ?? Date.now;
    this.api = options.screenApi ?? screen;
    this.api.on('display-added', this.onChange);
    this.api.on('display-removed', this.onChange);
    this.api.on('display-metrics-changed', this.onChange);
  }

  /** 连续 metrics 事件在 100ms 窗口内合并为一次刷新；不是轮询，不启动 PowerShell。 */
  private scheduleRefresh(): void {
    if (this.disposed || this.refreshTimer !== null) return;
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = null;
      if (!this.disposed) this.refresh();
    }, 100);
  }

  refresh(): DisplayGeometrySnapshot {
    if (this.disposed) throw new Error('DisplayGeometryRegistry disposed');
    const observedAt = this.now();
    this.version += 1;
    const displays = this.api.getAllDisplays().map((display) =>
      toDisplayGeometry(display, this.version, observedAt, this.api));
    const primaryId = String(this.api.getPrimaryDisplay().id);
    this.snapshot = {
      geometryVersion: this.version,
      observedAt,
      displays: displays.map((display) => ({ ...display, isPrimary: display.displayId === primaryId })),
    };
    for (const listener of [...this.listeners]) listener();
    return this.snapshot;
  }

  /** v7.7：显式刷新成功后通知订阅者；dispose 时清空全部监听。 */
  subscribe(listener: () => void): () => void {
    if (this.disposed) return () => undefined;
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  getSnapshot(): DisplayGeometrySnapshot {
    return this.snapshot ?? this.refresh();
  }

  getDisplay(displayId: string, geometryVersion?: number): DisplayGeometry {
    const snapshot = this.getSnapshot();
    if (geometryVersion !== undefined && snapshot.geometryVersion !== geometryVersion) {
      throw new Error('GEOMETRY_STALE');
    }
    const display = snapshot.displays.find((item) => item.displayId === displayId);
    if (!display) throw new Error('UNKNOWN_DISPLAY');
    return display;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.refreshTimer !== null) clearTimeout(this.refreshTimer);
    this.refreshTimer = null;
    this.api.off('display-added', this.onChange);
    this.api.off('display-removed', this.onChange);
    this.api.off('display-metrics-changed', this.onChange);
    this.listeners.clear();
    this.snapshot = null;
  }
}
