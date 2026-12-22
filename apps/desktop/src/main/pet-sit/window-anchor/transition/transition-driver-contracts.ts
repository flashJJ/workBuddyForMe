import type { AnchorEdge, DipRect } from '../../window-anchor-types';
import type { PetWindowAnchorReason } from '@wbfm/shared/pet';
import type { WindowEdgeTransitionEvent } from '../transition-events';

export interface TransitionDriveWindow {
  isDestroyed(): boolean;
  getBounds(): DipRect;
  setBounds?(bounds: DipRect): void;
  setPosition?(x: number, y: number): void;
}

export interface WindowEdgeTransitionDriverDeps {
  beginMotion?: (win: TransitionDriveWindow) => string | null;
  endMotion?: (movementId: string) => void;
  applyBounds?: (win: TransitionDriveWindow, movementId: string, bounds: DipRect) => boolean;
  fadeOut?: (win: TransitionDriveWindow) => void;
  fadeIn?: (win: TransitionDriveWindow) => void;
  getPetWindowGeneration?: () => number;
  now?: () => number;
  setInterval?: typeof setInterval;
  clearInterval?: typeof clearInterval;
  intervalMs?: number;
  maxSpeedDipPerSec?: number;
  onStateChange?: (event: WindowEdgeTransitionEvent) => void;
}

export interface TransitionStartMeta {
  edge: AnchorEdge;
  anchorGeneration: number;
  petWindowGeneration: number;
}

/** 仲裁停止原因 → 共享锚点事件原因（写失败/代际/关闭等保留准确语义，预抢占视为用户接管）。 */
export function mapMotionStopToAnchorReason(
  reason: 'preempted' | 'window-changed' | 'close' | 'stopped' | 'display-changed' | 'error' | 'quit',
): PetWindowAnchorReason {
  switch (reason) {
    case 'error': return 'write-failed';
    case 'window-changed': return 'window-generation-change';
    case 'display-changed': return 'display-changed';
    case 'close': return 'window-closed';
    case 'quit': return 'stopped';
    case 'preempted': return 'user-takeover';
    default: return 'stopped';
  }
}

export function safeBounds(win: TransitionDriveWindow): DipRect | null {
  try {
    const b = win.getBounds();
    return [b.x, b.y, b.width, b.height].every((n) => typeof n === 'number' && Number.isFinite(n))
      ? { ...b } : null;
  } catch {
    return null;
  }
}
