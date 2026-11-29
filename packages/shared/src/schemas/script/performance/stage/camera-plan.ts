/**
 * v6.0 M2：镜头预设与切换限制（纯策略）。
 *
 * 默认 wide；切换最短停留 800ms，同一场不超过 8 次。
 * `follow` 与走位同时存在时以 follow 为准（由运行时保留当前 follow）。
 */

import type { CameraPreset } from '../../cues';

export const CAMERA_MIN_DWELL_MS = 800;
export const CAMERA_MAX_SWITCHES_PER_SCENE = 8;

export type CameraFocus = 'wide' | 'speaker' | 'target' | 'follow';

export interface CameraView {
  focus: CameraFocus;
  /** 相对基准的取景缩放；1 = 原始全景 */
  zoom: number;
}

/** 预设 → 视图参数（具体相机实现由舞台/桌宠消费） */
export const CAMERA_VIEWS: Readonly<Record<CameraPreset, CameraView>> = {
  wide: { focus: 'wide', zoom: 1 },
  medium: { focus: 'speaker', zoom: 1.18 },
  close: { focus: 'target', zoom: 1.45 },
  'over-shoulder': { focus: 'target', zoom: 1.3 },
  follow: { focus: 'follow', zoom: 1.12 },
};

export type CameraRejectReason = 'min-dwell' | 'max-switches';

export type CameraRequestResult =
  | { ok: true }
  | { ok: false; reason: CameraRejectReason };

/** 单场镜头的节流器：按场景时间轴（ms）判断是否允许切换 */
export class CameraPlan {
  private lastSwitchAt: number | null = null;
  private switches = 0;

  constructor(
    private readonly maxSwitches = CAMERA_MAX_SWITCHES_PER_SCENE,
    private readonly minDwellMs = CAMERA_MIN_DWELL_MS,
  ) {}

  request(atMs: number): CameraRequestResult {
    if (this.switches >= this.maxSwitches) return { ok: false, reason: 'max-switches' };
    if (this.lastSwitchAt !== null && atMs - this.lastSwitchAt < this.minDwellMs) {
      return { ok: false, reason: 'min-dwell' };
    }
    this.lastSwitchAt = atMs;
    this.switches += 1;
    return { ok: true };
  }

  get count(): number {
    return this.switches;
  }

  get remaining(): number {
    return Math.max(0, this.maxSwitches - this.switches);
  }

  reset(): void {
    this.lastSwitchAt = null;
    this.switches = 0;
  }
}

/** 走位期间保持 follow；其余预设不因走位改变 */
export function cameraPresetAfterMove(active: CameraPreset | null): CameraPreset | null {
  return active === 'follow' ? 'follow' : active;
}
