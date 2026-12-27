/**
 * v5.6 桌宠在场/隐私/舒适运行时。
 *
 * 从 PetManager 抽出的可测试边界：采样、四态、隐私门、首次互动与窗口舒适参数。
 * 只读取聚合活动，不接触业务数据；所有 IPC 载荷在此净化。
 */
import { powerMonitor, screen } from 'electron';
import {
  PET_COMFORT_SIZE_SCALE,
  sanitizePetComfortSettings,
  sanitizePetFirstInteraction,
  sanitizePetPresenceSettings,
  sanitizePetPrivacyMode,
  type PetActivitySample,
  type PetComfortSettings,
  type PetPresenceSettings,
  type PetPrivacyMode,
} from '@wbfm/shared/pet';
import { PetActivitySampler } from './activity';
import { PetPresenceEngine } from './engine';
import { loadPetNativeInput } from './native-input';
import { PetTypingAggregator } from './typing';
import { markPetFirstInteraction } from './first-run';
import { FIRST_INTERACTION_CHANNEL, PRESENCE_CHANNEL } from '../pet-constants';
import { clampIntoDisplay } from '../pet-state';
import { PET_WINDOW_HEIGHT, PET_WINDOW_WIDTH, type CursorPoint } from '../pet-window';
import type { MainWindowLike, PetWindowLike } from '../pet-types';

export interface PetRuntimeDeps {
  userDataDir: string;
  getWindow: () => PetWindowLike | null;
  getMainWindow: () => MainWindowLike | null;
  isOpen: () => boolean;
  getCursor: () => CursorPoint;
  getIdleSeconds?: () => number;
  isLocked?: () => boolean;
  now?: () => number;
  setInterval?: typeof setInterval;
  clearInterval?: typeof clearInterval;
  getWorkArea?: (bounds: { x: number; y: number; width: number; height: number }) =>
    | { x: number; y: number; width: number; height: number }
    | null;
}

/**
 * Electron 45 打包态对 idleThreshold=0 会抛 `Invalid time value`（实测主进程弹错）；
 * 锁定检测改用 1s 阈值，并兜底为未锁屏。
 */
function readSystemIdleSeconds(): number {
  try {
    return Math.max(0, powerMonitor.getSystemIdleTime());
  } catch {
    return 0;
  }
}

function readSystemLocked(): boolean {
  try {
    return powerMonitor.getSystemIdleState(1) === 'locked';
  } catch {
    return false;
  }
}

export class PetRuntime {
  private readonly activity: PetActivitySampler;
  private readonly presence = new PetPresenceEngine();
  /** v5.7：键入聚合与可选原生钩子（默认不启动） */
  private readonly typing = new PetTypingAggregator();
  private readonly nativeInput = loadPetNativeInput();
  private presenceSettings: PetPresenceSettings = {
    enabled: false,
    sensitivity: 'balanced',
    typingEnabled: false,
  };
  private privacyMode: PetPrivacyMode = 'off';
  private comfort: PetComfortSettings = { scale: 1, opacity: 1, quiet: false, size: 'md' };
  /** 右键菜单「暂停陪伴信号」：会话级暂停，不改变用户设置 */
  private paused = false;

  constructor(private readonly deps: PetRuntimeDeps) {
    this.activity = new PetActivitySampler({
      getCursor: () => this.deps.getCursor(),
      getIdleSeconds: deps.getIdleSeconds ?? readSystemIdleSeconds,
      isLocked: deps.isLocked ?? readSystemLocked,
      getTyping: () => this.typing.snapshot(this.now()),
      now: deps.now,
      setInterval: deps.setInterval,
      clearInterval: deps.clearInterval,
      onSample: (sample) => this.onActivitySample(sample),
    });
  }

  /** 窗口新建/换模型后调用：应用舒适参数并按需启动采样 */
  onWindowAttached(win: PetWindowLike): void {
    this.applyComfort(win);
    if (this.presenceSettings.enabled && this.privacyMode === 'off' && !this.paused) {
      this.activity.start();
    }
    this.syncNativeInput();
  }

  reset(): void {
    this.activity.stop();
    this.nativeInput?.stop();
    this.typing.reset();
    this.presence.reset();
  }

  isPresenceAvailable(): boolean {
    return this.presenceSettings.enabled;
  }

  isPresencePaused(): boolean {
    return this.paused;
  }

  /** v7.9 Task 5：隐私模式（manual/auto）作为接近会话的外部暂停信号。 */
  isPrivacyActive(): boolean {
    return this.privacyMode !== 'off';
  }

  /** 右键菜单切换：暂停时立即停采；恢复时仅在已启用且非隐私模式下重启 */
  togglePresencePause(): boolean {
    this.paused = !this.paused;
    if (this.paused) {
      this.reset();
      return this.paused;
    }
    if (this.presenceSettings.enabled && this.privacyMode === 'off' && this.deps.isOpen()) {
      this.activity.start();
    }
    this.syncNativeInput();
    return this.paused;
  }

  reportPresenceConfig(raw: unknown): void {
    const next = sanitizePetPresenceSettings(raw);
    if (!next) return;
    const wasEnabled = this.presenceSettings.enabled;
    this.presenceSettings = next;
    if (!next.enabled) {
      this.reset();
      return;
    }
    if (!wasEnabled) this.presence.reset();
    if (this.deps.isOpen() && this.privacyMode === 'off' && !this.paused) this.activity.start();
    this.syncNativeInput();
  }

  reportPrivacy(raw: unknown): void {
    const mode = sanitizePetPrivacyMode(raw);
    if (!mode) return;
    this.privacyMode = mode;
    if (mode !== 'off') {
      this.reset();
      return;
    }
    if (this.presenceSettings.enabled && this.deps.isOpen() && !this.paused) this.activity.start();
    this.syncNativeInput();
  }

  reportFirstInteraction(raw: unknown): void {
    const event = sanitizePetFirstInteraction(raw);
    if (!event) return;
    markPetFirstInteraction(this.deps.userDataDir, event.kind, new Date(event.at));
    this.deps.getMainWindow()?.webContents.send(FIRST_INTERACTION_CHANNEL, event);
  }

  reportComfort(raw: unknown): void {
    const next = sanitizePetComfortSettings(raw);
    if (!next) return;
    // 旧调用（只改 scale/opacity/quiet）保留上一次大小档位，避免窗口尺寸被抹回 md
    this.comfort = { ...next, size: next.size ?? this.comfort.size ?? 'md' };
    this.applyComfort();
  }

  /** 当前舒适缩放 + 桌宠大小档位下的规范窗口尺寸（拖拽/滑行/坐立共用） */
  windowSize(): { width: number; height: number } {
    const sizeScale = PET_COMFORT_SIZE_SCALE[this.comfort.size ?? 'md'] ?? 1;
    const factor = this.comfort.scale * sizeScale;
    return {
      width: Math.round(PET_WINDOW_WIDTH * factor),
      height: Math.round(PET_WINDOW_HEIGHT * factor),
    };
  }

  private onActivitySample(sample: PetActivitySample): void {
    if (!this.presenceSettings.enabled || this.privacyMode !== 'off') return;
    const event = this.presence.update(sample, this.presenceSettings.sensitivity);
    if (!event) return;
    event.typing = sample.typing;
    const win = this.deps.getWindow();
    if (win && !win.isDestroyed()) win.webContents.send(PRESENCE_CHANNEL, event);
  }

  /** 键入钩子只在 presence + 打字开关都开启、未暂停/隐私/关窗时运行 */
  private syncNativeInput(): void {
    if (!this.nativeInput) return;
    const active =
      this.presenceSettings.enabled &&
      this.presenceSettings.typingEnabled &&
      this.privacyMode === 'off' &&
      !this.paused &&
      this.deps.isOpen();
    if (active) {
      this.nativeInput.start(() => this.typing.recordKey(this.now()));
    } else {
      this.nativeInput.stop();
    }
  }

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  private applyComfort(win: PetWindowLike | null = this.deps.getWindow()): void {
    if (!win || win.isDestroyed()) return;
    try {
      win.setOpacity?.(this.comfort.opacity);
    } catch {
      /* 平台不支持透明度：静默 no-op */
    }
    if (!win.setBounds) return;
    const { width, height } = this.windowSize();
    const bounds = win.getBounds();
    if (bounds.width === width && bounds.height === height) return;
    // 尺寸变化保持底边中点不动：脚底位置与角色水平中心不跳
    const next = {
      x: bounds.x + Math.round((bounds.width - width) / 2),
      y: bounds.y + bounds.height - height,
      width,
      height,
    };
    const workArea = this.deps.getWorkArea?.(bounds) ?? screen.getDisplayMatching(bounds).workArea;
    const clamped = clampIntoDisplay(next, { width, height }, [workArea], workArea);
    try {
      win.setBounds({ ...clamped, width, height });
    } catch {
      /* 窗口正在销毁等竞态：忽略 */
    }
  }
}
