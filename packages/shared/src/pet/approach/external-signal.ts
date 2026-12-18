/**
 * v7.9 Task 6：main → pet 外部只读失效信号契约（仅白名单原因，无坐标/键值/内容字段）。
 * 只允许在 active approach session 期间发送；旧 session/非法载荷由接收端一律丢弃。
 */
export const PET_APPROACH_EXTERNAL_SIGNAL_CHANNEL = 'pet:approach-external-signal';

export const PET_APPROACH_EXTERNAL_INVALIDATION_REASONS = [
  'occluded',
  'window-closed',
  'scroll-gone',
  'user-clicked-elsewhere',
] as const;

export type PetApproachExternalInvalidationReason =
  (typeof PET_APPROACH_EXTERNAL_INVALIDATION_REASONS)[number];

export interface PetApproachExternalSignal {
  type: 'invalidation';
  sessionKey: string;
  reason: PetApproachExternalInvalidationReason;
}

const MAX_SESSION_KEY_LENGTH = 200;
const REASON_SET: ReadonlySet<string> = new Set(PET_APPROACH_EXTERNAL_INVALIDATION_REASONS);

/** 与 web 指示层同口径：非空、不首尾带空白、长度上限 200。 */
export function isValidApproachExternalSessionKey(value: unknown): value is string {
  return typeof value === 'string' &&
    value.length > 0 &&
    value.length <= MAX_SESSION_KEY_LENGTH &&
    value.trim() === value;
}

/** 严格校验外部失效信号：未知字段/非法类型/枚举/sessionKey 一律丢弃（返回 null）。 */
export function parsePetApproachExternalSignal(raw: unknown): PetApproachExternalSignal | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  if (Object.keys(record).some((key) => key !== 'type' && key !== 'sessionKey' && key !== 'reason')) {
    return null;
  }
  if (record.type !== 'invalidation') return null;
  if (!isValidApproachExternalSessionKey(record.sessionKey)) return null;
  if (typeof record.reason !== 'string' || !REASON_SET.has(record.reason)) return null;
  return {
    type: 'invalidation',
    sessionKey: record.sessionKey,
    reason: record.reason as PetApproachExternalInvalidationReason,
  };
}
