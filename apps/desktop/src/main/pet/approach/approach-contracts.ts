/**
 * v7.9 Task 5：主进程 approach 编排注入契约（窗口/时钟/信号/移动全部注入，核心可单测）。
 */
import type { DisplayGeometrySnapshot } from '@wbfm/shared/schemas';
import type {
  PetApproachEvent,
  PetRoamingSignalSnapshot,
  PetSpatialContext,
} from '@wbfm/shared/pet';
import type { Rect } from '../pet-state';
import type { ApproachPoint } from './approach-context';
import type { ApproachReobserveFn } from './approach-reobserve';

export interface ApproachMoveStart {
  movementId: string;
  pathDip: ApproachPoint[];
  allowedDisplayId: string;
}

export interface ApproachCoordinatorDeps {
  now?: () => number;
  setTimeout?: typeof setTimeout;
  clearTimeout?: typeof clearTimeout;
  getWindowGeneration: () => number;
  getSpatialContext: () => PetSpatialContext | null;
  getDisplayGeometry?: () => DisplayGeometrySnapshot | null;
  getWorkArea: (bounds: Rect) => Rect | null;
  getPetSize: () => { width: number; height: number };
  getWindow: () => { isDestroyed(): boolean; getBounds(): Rect } | null;
  getSignals: () => PetRoamingSignalSnapshot;
  subscribeSignals: (listener: () => void) => () => void;
  refreshSignals?: () => void;
  isPrivacyActive: () => boolean;
  startMove: (move: ApproachMoveStart) => boolean;
  stopMove: (reason: string) => void;
  sendEvent: (event: PetApproachEvent) => void;
  /** v7.9 Task 5/6 P2：可选只读到达前复核；缺省保持原行为。 */
  reobserveTarget?: ApproachReobserveFn;
  log?: (message: string) => void;
}
