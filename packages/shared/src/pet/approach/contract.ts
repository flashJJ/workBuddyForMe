/**
 * v7.9 Task 5：main → pet 的 approach 会话状态事件契约（只读推送，无写/激活语义）。
 * 主进程持有生产 ApproachController 与移动线程；渲染层仅消费快照派生 attention。
 */
import type {
  ApproachDecision,
  ApproachStateSnapshot,
} from '../../schemas/performance/spatial/approach-controller-support';
import { validateApproachCandidates, type PetApproachCandidate } from './candidates';

export const PET_APPROACH_EVENT_CHANNEL = 'pet:approach-event';
export const PET_APPROACH_QUERY_CHANNEL = 'pet:get-approach';
export const PET_APPROACH_CONTROL_CHANNEL = 'pet:approach-control';

export type PetApproachControlAction = 'cancel' | 'reselect' | 'pause' | 'takeover' | 'confirm';

export interface PetApproachControlRequest {
  action: PetApproachControlAction;
  reason?: string;
}

const CONTROL_ACTIONS: readonly string[] = ['cancel', 'reselect', 'pause', 'takeover', 'confirm'];

/** 渲染层 → 主进程的受控 approach 操作（仅当前 pet sender 可用；不携带任意目标/坐标）。 */
export function parsePetApproachControlRequest(raw: unknown): PetApproachControlRequest | null {
  if (!record(raw)) return null;
  if (Object.keys(raw).some((key) => key !== 'action' && key !== 'reason')) return null;
  if (typeof raw.action !== 'string' || !CONTROL_ACTIONS.includes(raw.action)) return null;
  if (raw.reason !== undefined &&
      (typeof raw.reason !== 'string' || !/^[a-z0-9-]{1,40}$/.test(raw.reason))) return null;
  return {
    action: raw.action as PetApproachControlAction,
    ...(raw.reason !== undefined ? { reason: raw.reason } : {}),
  };
}

export interface PetApproachDisplay {
  displayId: string;
  geometryVersion: number;
  scaleFactor: number;
}

/** 会话来源：显式用户/工具请求可直接展示；后台观察建议受说话/忙碌等门控。 */
export const PET_APPROACH_ORIGINS = ['user-request', 'background'] as const;
export type PetApproachOrigin = (typeof PET_APPROACH_ORIGINS)[number];

export interface PetApproachEvent {
  windowGeneration: number;
  geometryVersion: number;
  generation: number;
  origin: PetApproachOrigin;
  display: PetApproachDisplay;
  snapshot: ApproachStateSnapshot;
  decision: ApproachDecision | null;
  /** v7.9 Task 6：可选多义候选（仅只读展示建议，不参与移动/动作信任判定）。 */
  candidates?: PetApproachCandidate[];
}

const PHASES: readonly string[] = ['idle', 'approaching', 'looking', 'arrived', 'indicating', 'stopped'];
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const nonNegInt = (value: unknown): value is number =>
  finite(value) && Number.isInteger(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER;
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function validDisplay(raw: unknown, geometryVersion: number): PetApproachDisplay | null {
  if (!record(raw)) return null;
  if (typeof raw.displayId !== 'string' || !raw.displayId.trim() || raw.displayId.length > 160) return null;
  if (!nonNegInt(raw.geometryVersion) || raw.geometryVersion !== geometryVersion) return null;
  if (!finite(raw.scaleFactor) || raw.scaleFactor <= 0 || raw.scaleFactor > 8) return null;
  return { displayId: raw.displayId, geometryVersion: raw.geometryVersion, scaleFactor: raw.scaleFactor };
}

function validSnapshot(raw: unknown): ApproachStateSnapshot | null {
  if (!record(raw)) return null;
  if (typeof raw.phase !== 'string' || !PHASES.includes(raw.phase)) return null;
  if (!nonNegInt(raw.epoch)) return null;
  if (raw.sessionId !== null && (typeof raw.sessionId !== 'string' || !raw.sessionId.trim())) return null;
  if (raw.activityId !== undefined && raw.activityId !== null && typeof raw.activityId !== 'string') return null;
  if (raw.target !== null && !record(raw.target)) return null;
  if (raw.plan !== null && !record(raw.plan)) return null;
  if (raw.indication !== undefined && raw.indication !== null && !record(raw.indication)) return null;
  if (raw.movementId !== undefined && raw.movementId !== null && typeof raw.movementId !== 'string') return null;
  if (raw.windowGeneration !== undefined && raw.windowGeneration !== null && !nonNegInt(raw.windowGeneration)) return null;
  if (raw.lastPosition !== undefined && raw.lastPosition !== null && !record(raw.lastPosition)) return null;
  if (raw.stopReason !== undefined && raw.stopReason !== null && typeof raw.stopReason !== 'string') return null;
  if (raw.intents !== undefined && !Array.isArray(raw.intents)) return null;
  return raw as unknown as ApproachStateSnapshot;
}

/** 旧事件缺省 origin 向后兼容视为显式 user-request；出现非法值一律判为无效事件。 */
function validOrigin(raw: unknown): PetApproachOrigin | null {
  if (raw === undefined) return 'user-request';
  return raw === 'user-request' || raw === 'background' ? raw : null;
}

function validDecision(raw: unknown): ApproachDecision | null | 'invalid' {
  if (raw === null || raw === undefined) return null;
  if (!record(raw)) return 'invalid';
  if (typeof raw.outcome !== 'string' || typeof raw.phase !== 'string' || typeof raw.accepted !== 'boolean') {
    return 'invalid';
  }
  return raw as unknown as ApproachDecision;
}

/** 严格校验主进程事件：字段非法、geometry 不一致或 decision 畸形一律丢弃。 */
export function parsePetApproachEvent(raw: unknown): PetApproachEvent | null {
  if (!record(raw)) return null;
  const { windowGeneration, geometryVersion, generation } = raw;
  if (!nonNegInt(windowGeneration) || !nonNegInt(geometryVersion) || !nonNegInt(generation)) return null;
  const origin = validOrigin(raw.origin);
  if (!origin) return null;
  const display = validDisplay(raw.display, geometryVersion);
  if (!display) return null;
  const snapshot = validSnapshot(raw.snapshot);
  if (!snapshot) return null;
  const decision = validDecision(raw.decision);
  if (decision === 'invalid') return null;
  let candidates: PetApproachCandidate[] = [];
  if (raw.candidates !== undefined) {
    const parsed = validateApproachCandidates(raw.candidates, { target: snapshot.target, display });
    if (parsed === null) return null;
    candidates = parsed;
  }
  return {
    windowGeneration, geometryVersion, generation, origin, display, snapshot, decision,
    ...(candidates.length > 0 ? { candidates } : {}),
  };
}
