/**
 * v7.39 待机隐私门纯状态机（候选 31 / D-4、D-5、D-6）：
 * - off：保持现状（武装即持续上传，不进入待机）；
 * - standby：空闲达到阈值进入待机，待机期不上传识别；
 * - 本机唤醒词引擎未接入，待机一律标记 fallback（回退为手动点按唤醒）。
 */

export const VOICE_STANDBY_MODES = ['off', 'standby'] as const;
export type VoiceStandbyMode = (typeof VOICE_STANDBY_MODES)[number];

export type VoiceStandbyPhase = 'active' | 'standby';

export const DEFAULT_STANDBY_IDLE_MS = 30_000;

export interface VoiceStandbyState {
  mode: VoiceStandbyMode;
  phase: VoiceStandbyPhase;
  lastActivityAt: number;
  /** 待机时本机唤醒不可用 → 需手动点按唤醒（本版恒为 true 当处于待机） */
  fallback: boolean;
}

export function sanitizeStandbyMode(value: unknown): VoiceStandbyMode {
  return typeof value === 'string' && (VOICE_STANDBY_MODES as readonly string[]).includes(value)
    ? (value as VoiceStandbyMode)
    : 'off';
}

export function createStandbyState(mode: unknown = 'off', now = Date.now()): VoiceStandbyState {
  return { mode: sanitizeStandbyMode(mode), phase: 'active', lastActivityAt: now, fallback: false };
}

/** 仅活动态刷新最近活动时间；待机中不因本地噪声自动唤醒 */
export function noteStandbyActivity(state: VoiceStandbyState, now = Date.now()): VoiceStandbyState {
  return state.phase === 'active' ? { ...state, lastActivityAt: now } : state;
}

export function shouldEnterStandby(
  state: VoiceStandbyState,
  now: number,
  idleMs: number = DEFAULT_STANDBY_IDLE_MS,
): boolean {
  const window = Number.isFinite(idleMs) && idleMs >= 0 ? idleMs : DEFAULT_STANDBY_IDLE_MS;
  return state.mode === 'standby' && state.phase === 'active' && now - state.lastActivityAt >= window;
}

export function enterStandby(state: VoiceStandbyState): VoiceStandbyState {
  if (state.mode !== 'standby' || state.phase === 'standby') return state;
  return { ...state, phase: 'standby', fallback: true };
}

/** 只有 active 才允许上传识别（standby 期绝不上传） */
export function standbyAllowsUpload(state: VoiceStandbyState): boolean {
  return state.phase === 'active';
}

/** standby 期样本只进入本地环形缓冲 */
export function standbyShouldBuffer(state: VoiceStandbyState): boolean {
  return state.phase === 'standby';
}

export function wakeStandby(state: VoiceStandbyState, now = Date.now()): VoiceStandbyState {
  if (state.phase === 'active') return noteStandbyActivity(state, now);
  return { ...state, phase: 'active', lastActivityAt: now, fallback: false };
}

/** 切换待机策略：关掉时立即回到 active；开启时刷新活动时间重新计时 */
export function setStandbyMode(
  state: VoiceStandbyState,
  mode: unknown,
  now = Date.now(),
): VoiceStandbyState {
  const next = sanitizeStandbyMode(mode);
  if (next === state.mode) return state;
  if (next === 'off') {
    return { mode: 'off', phase: 'active', lastActivityAt: now, fallback: false };
  }
  return { ...state, mode: next, phase: 'active', lastActivityAt: now, fallback: false };
}
