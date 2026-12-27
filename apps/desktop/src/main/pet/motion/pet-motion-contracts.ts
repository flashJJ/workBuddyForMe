/**
 * v7.8 Task 4：主进程窗口移动契约（请求/优先级/窗口接口/快照），供仲裁者与漫步控制器复用。
 */
import type { Rect } from '../pet-state';
import type { PetContentInsets } from './bounds/pet-content-insets';

export type PetMotionSource = 'drag' | 'throw' | 'sit' | 'transition' | 'task' | 'roam';
export const PET_MOTION_PRIORITY: Record<PetMotionSource, number> = {
  drag: 100, throw: 80, sit: 60, transition: 50, task: 40, roam: 20,
};
export const PET_MOTION_MIN_INTERVAL_MS = 34;

export interface MotionPoint { x: number; y: number }

export interface WindowMotionRequest {
  movementId: string;
  windowGeneration: number;
  source: PetMotionSource;
  priority?: number;
  pathDip?: MotionPoint[];
  speedDip?: number;
  crossDisplay?: boolean;
  allowedDisplayId?: string | null;
  /** 可见内容框内缩（DIP）：工作区夹紧按内容框而非透明整窗（仅漫游路径设置） */
  contentInsets?: PetContentInsets;
}

export interface PetMotionWindow {
  isDestroyed(): boolean;
  getBounds(): Rect;
  setBounds?(bounds: Rect): void;
  setPosition?(x: number, y: number): void;
}

export interface PetWindowMotionArbiterDeps {
  getFixedSize: () => { width: number; height: number };
  getWorkArea?: (bounds: Rect) => Rect | null;
  getDisplayId?: (bounds: Rect) => string | null;
  now?: () => number;
  setTimeout?: typeof setTimeout;
  clearTimeout?: typeof clearTimeout;
  minIntervalMs?: number;
  log?: (message: string) => void;
}

export type MotionStopReason =
  | 'preempted' | 'window-changed' | 'close' | 'stopped' | 'display-changed' | 'error' | 'quit';

export interface MotionRequestResult {
  ok: boolean;
  idempotent?: boolean;
  reason?: string;
}

export interface MotionRequestOptions {
  onStop?: (reason: MotionStopReason) => void;
  onPause?: (reason: string) => void;
  onResume?: () => void;
}

export interface PetMotionArbiterSnapshot {
  active: WindowMotionRequest | null;
  paused: boolean;
  pausedReason: string | null;
  epoch: number;
  writeCount: number;
  coalescedWrites: number;
  rejectedWrites: number;
  writeErrors: number;
  pendingWrite: boolean;
  windowGeneration: number;
  minIntervalMs: number;
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const SOURCES: PetMotionSource[] = ['drag', 'throw', 'sit', 'transition', 'roam', 'task'];

export function validMotionRequest(request: WindowMotionRequest): string | null {
  if (!request || typeof request !== 'object') return 'invalid-request';
  if (typeof request.movementId !== 'string' || !request.movementId.trim()) return 'invalid-movement-id';
  if (!Number.isInteger(request.windowGeneration) || request.windowGeneration < 0) return 'invalid-window-generation';
  if (!SOURCES.includes(request.source)) return 'invalid-source';
  if (request.priority !== undefined && !finite(request.priority)) return 'invalid-priority';
  if (request.speedDip !== undefined && (!finite(request.speedDip) || request.speedDip < 0)) return 'invalid-speed';
  if (request.pathDip !== undefined && (!Array.isArray(request.pathDip) ||
      request.pathDip.some((p) => !p || !finite(p.x) || !finite(p.y)))) return 'invalid-path';
  if (request.allowedDisplayId !== undefined && request.allowedDisplayId !== null &&
      typeof request.allowedDisplayId !== 'string') return 'invalid-display-id';
  if (request.contentInsets !== undefined) {
    const insets = request.contentInsets;
    if (!insets || typeof insets !== 'object' ||
        ![insets.left, insets.top, insets.right, insets.bottom]
          .every((v) => finite(v) && v >= 0)) return 'invalid-content-insets';
  }
  return null;
}
