import {
  PET_SCRIPT_SCHEDULE_LIMITS,
  type PetScriptAutoBlock,
  type PetScriptScheduleSummary,
} from '@wbfm/shared/schemas';

/**
 * v6.0 M5：每日剧场调度（不新建常驻定时器）。
 *
 * - 默认开启、每天 2 场；20:00 后进入当日窗口（0–23 可调）；
 * - 窗口内首次检查立即到期，之后两次之间至少间隔 30 分钟；
 * - 服务端每 15 分钟心跳一次 tick，客户端心跳保留，两边按日期与间隔去重；
 * - 勿扰时段内跳过且不消耗当日次数，勿扰结束后仍在窗口内则顺延生成；
 * - `enabled` / `perDay` / `windowHour` 跨天保留，`runsToday` / `lastRunAt` 每天清零。
 */

export const PET_SCRIPT_SCHEDULE_KEY = 'pet-script.schedule';
/** 两次自动生成之间的最小间隔 */
export const SCHEDULE_MIN_INTERVAL_MS = 30 * 60 * 1000;

export interface ScheduleState {
  /** YYYY-MM-DD（本地时区） */
  date: string;
  enabled: boolean;
  perDay: number;
  /** 每日生成窗口（0–23 点）；到达后才触发 */
  windowHour: number;
  runsToday: number;
  lastRunAt: number | null;
}

export interface PetScriptScheduleStore {
  load(): unknown;
  save(state: ScheduleState): void;
}

/** 用户设置里的勿扰时段（缺省开启 23:00–06:00） */
export interface QuietHours {
  enabled: boolean;
  startHour: number;
  endHour: number;
}

export function isQuietHour(hour: number, quiet: QuietHours | null | undefined): boolean {
  if (!quiet?.enabled) return false;
  const { startHour, endHour } = quiet;
  if (!Number.isFinite(startHour) || !Number.isFinite(endHour) || startHour === endHour) {
    return false;
  }
  return startHour < endHour
    ? hour >= startHour && hour < endHour
    : hour >= startHour || hour < endHour;
}

/** 从 AppSettings 取勿扰配置：关闭开关或字段缺失时按默认 23–6 处理 */
export function quietHoursFrom(settings: {
  doNotDisturbEnabled?: boolean;
  doNotDisturbStartHour?: number;
  doNotDisturbEndHour?: number;
}): QuietHours {
  return {
    enabled: settings.doNotDisturbEnabled !== false,
    startHour: settings.doNotDisturbStartHour ?? 23,
    endHour: settings.doNotDisturbEndHour ?? 6,
  };
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

function countOrZero(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

/** 次数归一到 0–24；旧数据没有该字段时用默认值 */
export function normalizePerDay(value: unknown): number {
  const { defaultPerDay, minPerDay, maxPerDay } = PET_SCRIPT_SCHEDULE_LIMITS;
  if (typeof value !== 'number' || !Number.isFinite(value)) return defaultPerDay;
  return Math.min(maxPerDay, Math.max(minPerDay, Math.floor(value)));
}

/** 生成窗口归一到 0–23 点；旧数据没有该字段时用默认 20 点 */
export function normalizeWindowHour(value: unknown): number {
  const { defaultWindowHour, minWindowHour, maxWindowHour } = PET_SCRIPT_SCHEDULE_LIMITS;
  if (typeof value !== 'number' || !Number.isFinite(value)) return defaultWindowHour;
  return Math.min(maxWindowHour, Math.max(minWindowHour, Math.floor(value)));
}

/**
 * 跨天重置今日次数与上次运行时间，保留用户开关/每日次数/生成窗口。
 * v6.0 M5：旧数据没有 enabled 字段时按默认开启处理，显式 false 仍保持关闭。
 */
export function resolveScheduleState(raw: unknown, date: string): ScheduleState {
  const value = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
  const perDay = normalizePerDay(value?.perDay);
  const windowHour = normalizeWindowHour(value?.windowHour);
  if (!value) {
    return { date, enabled: true, perDay, windowHour, runsToday: 0, lastRunAt: null };
  }
  const enabled = value.enabled !== false;
  if (value.date !== date) {
    return { date, enabled, perDay, windowHour, runsToday: 0, lastRunAt: null };
  }
  return {
    date,
    enabled,
    perDay,
    windowHour,
    runsToday: countOrZero(value.runsToday),
    lastRunAt: numberOrNull(value.lastRunAt),
  };
}

export function setScheduleEnabled(state: ScheduleState, enabled: boolean): ScheduleState {
  return { ...state, enabled };
}

export function setSchedulePerDay(state: ScheduleState, perDay: number): ScheduleState {
  return { ...state, perDay: normalizePerDay(perDay) };
}

export function setScheduleWindowHour(state: ScheduleState, windowHour: number): ScheduleState {
  return { ...state, windowHour: normalizeWindowHour(windowHour) };
}

export function scheduleSummary(state: ScheduleState): PetScriptScheduleSummary {
  return {
    enabled: state.enabled,
    perDay: state.perDay,
    runsToday: state.runsToday,
    windowHour: state.windowHour,
  };
}

/** 到期判定：到达当日窗口；首次立即到期；之后距上次运行满 30 分钟且次数未用尽 */
export function isScheduleDue(state: ScheduleState, now: Date): boolean {
  if (!state.enabled) return false;
  if (now.getHours() < state.windowHour) return false;
  if (state.runsToday >= state.perDay) return false;
  if (state.lastRunAt === null) return true;
  return now.getTime() - state.lastRunAt >= SCHEDULE_MIN_INTERVAL_MS;
}

export function markScheduleRun(state: ScheduleState, now: Date): ScheduleState {
  return { ...state, runsToday: state.runsToday + 1, lastRunAt: now.getTime() };
}

export interface AutoScheduleDescription {
  /** null = 现在就会触发 */
  blocked: PetScriptAutoBlock | null;
  /** 下次可触发时间（毫秒）；blocked=null 时为 now */
  nextRunAt: number | null;
}

/** 勿扰结束时间；不在勿扰时段返回 null（跨夜按次日结束） */
function quietUntilMs(now: Date, quiet: QuietHours | null | undefined): number | null {
  if (!quiet?.enabled) return null;
  const { startHour, endHour } = quiet;
  if (!Number.isFinite(startHour) || !Number.isFinite(endHour) || startHour === endHour) return null;
  if (!isQuietHour(now.getHours(), quiet)) return null;
  const end = new Date(now);
  end.setMinutes(0, 0, 0);
  // 跨夜（23–6）：当前小时已过开始点 → 结束在明天
  if (startHour > endHour && now.getHours() >= startHour) end.setDate(end.getDate() + 1);
  end.setHours(endHour, 0, 0, 0);
  return end.getTime();
}

/**
 * v6.1 T5.0c：设置页状态卡用的排期描述。
 * 依次叠加窗口 / 勿扰 / 最小间隔三个约束，取最晚的那个作为下次可触发时间。
 */
export function describeAutoSchedule(
  state: ScheduleState,
  now: Date,
  quiet?: QuietHours | null,
): AutoScheduleDescription {
  if (!state.enabled) return { blocked: 'disabled', nextRunAt: null };
  if (state.runsToday >= state.perDay) return { blocked: 'daily-cap', nextRunAt: null };

  const nowMs = now.getTime();
  let candidate = nowMs;
  let blocked: PetScriptAutoBlock | null = null;

  const windowStart = new Date(now);
  windowStart.setHours(state.windowHour, 0, 0, 0);
  if (nowMs < windowStart.getTime()) {
    candidate = windowStart.getTime();
    blocked = 'window';
  }
  const quietUntil = quietUntilMs(now, quiet);
  if (quietUntil !== null && quietUntil > candidate) {
    candidate = quietUntil;
    blocked = 'quiet-hours';
  }
  if (state.lastRunAt !== null) {
    const intervalAt = state.lastRunAt + SCHEDULE_MIN_INTERVAL_MS;
    if (intervalAt > candidate) {
      candidate = intervalAt;
      blocked = 'interval';
    }
  }
  return { blocked, nextRunAt: candidate };
}
