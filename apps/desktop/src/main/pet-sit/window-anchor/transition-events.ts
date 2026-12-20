/**
 * v7.11 Task 3：窗口边缘转场驱动事件（经 PetManager 转为共享 PetWindowAnchorStateEvent 后通过 IPC 发送）。
 */
import type { AnchorEdge } from '../window-anchor-types';
import type { PetWindowAnchorReason } from '@wbfm/shared/pet';

export interface WindowEdgeTransitionEvent {
  status: 'transitioning' | 'attached' | 'detached';
  reason: PetWindowAnchorReason | null;
  edge: AnchorEdge | null;
  movementId: string | null;
  petWindowGeneration: number;
  anchorGeneration: number;
  stepIndex: number;
  stepCount: number;
  actualBounds: { x: number; y: number; width: number; height: number } | null;
  targetBounds: { x: number; y: number; width: number; height: number } | null;
  timestamp: number;
}
