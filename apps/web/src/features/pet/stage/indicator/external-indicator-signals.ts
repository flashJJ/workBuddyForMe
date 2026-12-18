/**
 * v7.9 Task 6：指示层外部只读信号契约与纯映射。
 * 外部信号仅允许触发四类失效原因或 meeting/game 门控；不含 OS 钩子、窗口写入或假信号。
 */
import {
  evaluateIndicatorGate,
  type IndicatorGateDecision,
  type IndicatorGateInput,
} from './indicator-contract';

export const INDICATOR_EXTERNAL_INVALIDATION_REASONS = [
  'occluded',
  'window-closed',
  'scroll-gone',
  'user-clicked-elsewhere',
] as const;

export type IndicatorExternalInvalidationReason =
  (typeof INDICATOR_EXTERNAL_INVALIDATION_REASONS)[number];

export const INDICATOR_EXTERNAL_GATE_KEYS = ['meeting', 'game'] as const;

export type IndicatorExternalGateKey = (typeof INDICATOR_EXTERNAL_GATE_KEYS)[number];

export interface IndicatorExternalGateSignals {
  meeting: boolean;
  game: boolean;
}

type IndicatorExternalSignalBase = {
  /** 绑定当前 active approach session（sessionId:epoch）；旧 session 信号一律拒绝。 */
  sessionKey: string;
};

export type IndicatorExternalSignal =
  | (IndicatorExternalSignalBase & {
      type: 'invalidation';
      reason: IndicatorExternalInvalidationReason;
    })
  | (IndicatorExternalSignalBase & {
      type: 'gate';
      key: IndicatorExternalGateKey;
      active: boolean;
    });

export type IndicatorExternalGateFlags = Omit<IndicatorGateInput, 'origin'>;

export interface IndicatorExternalSignalEffect {
  invalidate?: IndicatorExternalInvalidationReason;
  gate?: { key: IndicatorExternalGateKey; active: boolean };
}

const MAX_SESSION_KEY_LENGTH = 200;
const INVALIDATION_REASON_SET: ReadonlySet<string> = new Set(INDICATOR_EXTERNAL_INVALIDATION_REASONS);
const GATE_KEY_SET: ReadonlySet<string> = new Set(INDICATOR_EXTERNAL_GATE_KEYS);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isValidSessionKey(value: unknown): value is string {
  return typeof value === 'string' &&
    value.length > 0 &&
    value.length <= MAX_SESSION_KEY_LENGTH &&
    value.trim() === value;
}

/** 运行时严格校验外部信号：类型/枚举/布尔/sessionKey 任一非法即整条丢弃（返回 null）。 */
export function parseIndicatorExternalSignal(raw: unknown): IndicatorExternalSignal | null {
  if (!isPlainRecord(raw)) return null;
  if (!isValidSessionKey(raw.sessionKey)) return null;
  if (raw.type === 'invalidation') {
    if (typeof raw.reason !== 'string' || !INVALIDATION_REASON_SET.has(raw.reason)) return null;
    return {
      type: 'invalidation',
      sessionKey: raw.sessionKey,
      reason: raw.reason as IndicatorExternalInvalidationReason,
    };
  }
  if (raw.type === 'gate') {
    if (typeof raw.key !== 'string' || !GATE_KEY_SET.has(raw.key)) return null;
    if (typeof raw.active !== 'boolean') return null;
    return {
      type: 'gate',
      sessionKey: raw.sessionKey,
      key: raw.key as IndicatorExternalGateKey,
      active: raw.active,
    };
  }
  return null;
}

/** 严格读取布尔开关：只有 === true 才生效，非法/缺省值一律按 false（不阻断、不造信号）。 */
export function normalizeExternalGateSignals(raw: unknown): IndicatorExternalGateSignals {
  if (!isPlainRecord(raw)) return { meeting: false, game: false };
  return {
    meeting: raw.meeting === true,
    game: raw.game === true,
  };
}

function readMeetingActive(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  if (!isPlainRecord(value)) return false;
  return value.status === 'active';
}

function readGameActive(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  if (!isPlainRecord(value)) return false;
  return value.active === true || value.status === 'active';
}

/**
 * 可选只读状态映射：把仓库已有会议/游戏只读状态转为外部门控信号。
 * 仅识别明确 active（如 MeetingLiveState.status === 'active'）；缺失/未知一律 false，不推断、不造假信号。
 */
export function deriveExternalGateSignalsFromReadonlyState(
  sources: unknown,
): IndicatorExternalGateSignals {
  if (!isPlainRecord(sources)) return { meeting: false, game: false };
  return {
    meeting: readMeetingActive(sources.meeting),
    game: readGameActive(sources.game),
  };
}

/** 合并 base gate 与外部 meeting/game：只能新增阻断，不能清除既有 true 或改写 origin。 */
export function mergeExternalGateSignals(
  base: Partial<IndicatorExternalGateFlags> | null | undefined,
  external: unknown,
): IndicatorExternalGateFlags {
  const source: Partial<IndicatorExternalGateFlags> =
    base && typeof base === 'object' ? base : {};
  const normalized = normalizeExternalGateSignals(external);
  return {
    sleeping: source.sleeping === true,
    quiet: source.quiet === true,
    voiceActive: source.voiceActive === true,
    speaking: source.speaking === true,
    meeting: source.meeting === true || normalized.meeting,
    game: source.game === true || normalized.game,
    busy: source.busy === true,
    dnd: source.dnd === true,
  };
}

/** 合并外部门控后按既有优先级判定：sleeping/quiet 始终最优先，user-request 仍可绕过其他阻断。 */
export function evaluateExternalIndicatorGate(
  input: IndicatorGateInput | null | undefined,
  external: unknown,
): IndicatorGateDecision {
  if (!input || typeof input !== 'object') return evaluateIndicatorGate(input);
  const flags = mergeExternalGateSignals(input, external);
  const origin = input.origin === 'user-request' ? 'user-request' : 'background';
  return evaluateIndicatorGate({ ...flags, origin });
}

/** 把外部原始信号解析为作用；仅匹配当前 active approach session，其余返回 null。 */
export function resolveExternalIndicatorSignal(
  raw: unknown,
  activeSessionKey: string | null | undefined,
): IndicatorExternalSignalEffect | null {
  if (!isValidSessionKey(activeSessionKey)) return null;
  const signal = parseIndicatorExternalSignal(raw);
  if (!signal || signal.sessionKey !== activeSessionKey) return null;
  if (signal.type === 'invalidation') return { invalidate: signal.reason };
  return { gate: { key: signal.key, active: signal.active } };
}
