/**
 * 桌宠在场信号契约（v5.6）。
 *
 * 只承载「聚合活动」：鼠标速率、系统空闲、锁屏与四态；不含键值、窗口标题、
 * 屏幕内容。主进程与渲染层都按这里的枚举/净化函数收口，IPC 载荷不可信。
 */

export const PET_PRESENCE_STATES = ['active', 'working', 'idle', 'away'] as const;
export type PetPresenceState = (typeof PET_PRESENCE_STATES)[number];

export const PET_PRESENCE_SENSITIVITIES = ['low', 'balanced', 'high'] as const;
export type PetPresenceSensitivity = (typeof PET_PRESENCE_SENSITIVITIES)[number];

export const PET_PRIVACY_MODES = ['off', 'manual', 'auto'] as const;
export type PetPrivacyMode = (typeof PET_PRIVACY_MODES)[number];

export const PET_FIRST_INTERACTION_KINDS = ['touch', 'chat'] as const;
export type PetFirstInteractionKind = (typeof PET_FIRST_INTERACTION_KINDS)[number];

export interface PetActivitySample {
  /** 采样时间（epoch ms） */
  at: number;
  /** 单位时间鼠标位移（DIP/秒），仅用于强度，不参与隐私存储 */
  mousePxPerSec: number;
  /** 系统空闲秒数 */
  idleSeconds: number;
  /** 锁屏/休眠期间为 true */
  locked: boolean;
  /** v5.7：最近 60s 按键次数（只计数，不含键值） */
  keysPerMin: number;
  /** v5.7：最近 3s 内有按键 */
  typing: boolean;
}

export interface PetPresenceEvent {
  state: PetPresenceState;
  /** 状态进入时间（epoch ms） */
  since: number;
  /** 0..1，仅用于呼吸/摆动幅度 */
  intensity: number;
  /** v5.7：事件产生时是否处于连续输入（缺省 false） */
  typing?: boolean;
  /** v7.66：同态活跃期鼠标活动脉冲（不携带坐标/键值），用于渲染层给轻量互动反馈 */
  activity?: 'mouse';
}

export interface PetPresenceSettings {
  enabled: boolean;
  sensitivity: PetPresenceSensitivity;
  /** v5.7：键入增强开关（默认关闭，仅 presence 开启时生效） */
  typingEnabled: boolean;
}

export interface PetFirstInteraction {
  at: number;
  kind: PetFirstInteractionKind;
}

/** 桌宠大小五档（v7.22）+ 窗口尺寸系数：窗口随档位整体缩放，模型在窗口内保持同比例取景 */
export type PetComfortSize = 'xxs' | 'xs' | 'sm' | 'md' | 'lg';
export const PET_COMFORT_SIZE_SCALE: Record<PetComfortSize, number> = {
  xxs: 0.45, xs: 0.6, sm: 0.8, md: 1, lg: 1.2,
};

/** v5.6：舒适控制（连续缩放 / 不透明度 / 安静模式）；v7.64 增加桌宠大小档位 */
export interface PetComfortSettings {
  scale: number;
  opacity: number;
  quiet: boolean;
  /** 桌宠大小档位；缺省保持主进程上一次档位（旧调用只改缩放/透明度） */
  size?: PetComfortSize;
}

export const PET_SCALE_MIN = 0.6;
export const PET_SCALE_MAX = 1.5;
export const PET_OPACITY_MIN = 0.2;
export const PET_OPACITY_MAX = 1;

const STATE_SET = new Set<string>(PET_PRESENCE_STATES);
const SENSITIVITY_SET = new Set<string>(PET_PRESENCE_SENSITIVITIES);
const PRIVACY_SET = new Set<string>(PET_PRIVACY_MODES);
const FIRST_KIND_SET = new Set<string>(PET_FIRST_INTERACTION_KINDS);

function finite(value: unknown): number | null {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

/** 主进程/渲染层边界：非法结构、未知枚举、越界数值一律丢弃 */
export function sanitizePetPresenceEvent(input: unknown): PetPresenceEvent | null {
  if (typeof input !== 'object' || input === null) return null;
  const record = input as Record<string, unknown>;
  if (typeof record.state !== 'string' || !STATE_SET.has(record.state)) return null;
  const since = finite(record.since);
  const intensity = finite(record.intensity);
  if (since === null || since < 0 || intensity === null) return null;
  return {
    state: record.state as PetPresenceState,
    since: Math.round(since),
    intensity: Math.min(1, Math.max(0, intensity)),
    typing: record.typing === true,
    ...(record.activity === 'mouse' ? { activity: 'mouse' as const } : {}),
  };
}

export function sanitizePetPresenceSettings(input: unknown): PetPresenceSettings | null {
  if (typeof input !== 'object' || input === null) return null;
  const record = input as Record<string, unknown>;
  if (typeof record.enabled !== 'boolean') return null;
  if (
    typeof record.sensitivity !== 'string' ||
    !SENSITIVITY_SET.has(record.sensitivity)
  ) {
    return null;
  }
  return {
    enabled: record.enabled,
    sensitivity: record.sensitivity as PetPresenceSensitivity,
    typingEnabled: record.typingEnabled === true,
  };
}

export function sanitizePetPrivacyMode(input: unknown): PetPrivacyMode | null {
  return typeof input === 'string' && PRIVACY_SET.has(input)
    ? (input as PetPrivacyMode)
    : null;
}

export function sanitizePetFirstInteraction(input: unknown): PetFirstInteraction | null {
  if (typeof input !== 'object' || input === null) return null;
  const record = input as Record<string, unknown>;
  const at = finite(record.at);
  if (at === null || at < 0) return null;
  if (typeof record.kind !== 'string' || !FIRST_KIND_SET.has(record.kind)) return null;
  return { at: Math.round(at), kind: record.kind as PetFirstInteractionKind };
}

export function sanitizePetComfortSettings(input: unknown): PetComfortSettings | null {
  if (typeof input !== 'object' || input === null) return null;
  const record = input as Record<string, unknown>;
  const scale = finite(record.scale);
  const opacity = finite(record.opacity);
  if (scale === null || opacity === null) return null;
  const size = typeof record.size === 'string' && record.size in PET_COMFORT_SIZE_SCALE
    ? (record.size as PetComfortSize)
    : undefined;
  return {
    scale: Math.min(PET_SCALE_MAX, Math.max(PET_SCALE_MIN, scale)),
    opacity: Math.min(PET_OPACITY_MAX, Math.max(PET_OPACITY_MIN, opacity)),
    quiet: record.quiet === true,
    ...(size ? { size } : {}),
  };
}
