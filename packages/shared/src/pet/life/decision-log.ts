/**
 * v7.12 决策日志：记录交互网关的接受/拒绝/完成/中断与评分理由，
 * 存储于 settings_kv 的 pet-life.decisions.<selfKey>；只保留最近 N 条。
 */
import { LIFE_ACTION_IDS, type LifeActionId } from './decision';

export const LIFE_DECISION_LOG_VERSION = 1 as const;
export const LIFE_DECISION_LIMITS = { entries: 60, note: 120, reasons: 8 } as const;
export const LIFE_DECISION_OUTCOMES = ['accepted', 'declined', 'completed', 'interrupted'] as const;
export type LifeDecisionOutcome = (typeof LIFE_DECISION_OUTCOMES)[number];

export interface LifeDecisionRecord {
  id: string;
  at: string;
  actionId: LifeActionId;
  outcome: LifeDecisionOutcome;
  score: number | null;
  reasons: string[];
  note: string | null;
}

export interface LifeDecisionLog {
  version: typeof LIFE_DECISION_LOG_VERSION;
  selfKey: string;
  entries: LifeDecisionRecord[];
  updatedAt: string;
}

export interface LifeDecisionInput {
  actionId: LifeActionId;
  outcome: LifeDecisionOutcome;
  score?: number | null;
  reasons?: readonly string[];
  note?: string | null;
  /** 可选注入时间（ISO），便于测试与落账对齐 */
  at?: string;
}

function text(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function uniqueId(existing: readonly string[], now: string): string {
  const stamp = now.replace(/[^0-9]/g, '').slice(0, 14) || '0';
  let seq = existing.length + 1;
  let candidate = `decision-${stamp}-${seq}`;
  while (existing.includes(candidate)) {
    seq += 1;
    candidate = `decision-${stamp}-${seq}`;
  }
  return candidate;
}

export function createDefaultDecisionLog(
  selfKey: string,
  now: string = new Date().toISOString(),
): LifeDecisionLog {
  return { version: LIFE_DECISION_LOG_VERSION, selfKey, entries: [], updatedAt: now };
}

function sanitizeEntry(raw: unknown, fallbackNow: string, fallbackIndex: number): LifeDecisionRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  if (typeof value.actionId !== 'string') return null;
  if (!(LIFE_ACTION_IDS as readonly string[]).includes(value.actionId)) return null;
  if (typeof value.outcome !== 'string') return null;
  if (!(LIFE_DECISION_OUTCOMES as readonly string[]).includes(value.outcome)) return null;
  const reasons = Array.isArray(value.reasons)
    ? value.reasons.map((item) => text(item, 40)).filter(Boolean).slice(0, LIFE_DECISION_LIMITS.reasons)
    : [];
  const score = typeof value.score === 'number' && Number.isFinite(value.score)
    ? round3(value.score)
    : null;
  const at = text(value.at, 40) || fallbackNow;
  return {
    id: text(value.id, 60) || `decision-fallback-${fallbackIndex + 1}`,
    at,
    actionId: value.actionId as LifeActionId,
    outcome: value.outcome as LifeDecisionOutcome,
    score,
    reasons,
    note: text(value.note, LIFE_DECISION_LIMITS.note) || null,
  };
}

/** 读取持久化值时做保守净化；版本不符或损坏回落空日志。 */
export function sanitizeDecisionLog(
  raw: unknown,
  selfKey: string,
  now: string = new Date().toISOString(),
): LifeDecisionLog {
  const fallback = createDefaultDecisionLog(selfKey, now);
  if (!raw || typeof raw !== 'object') return fallback;
  const value = raw as Record<string, unknown>;
  if (value.version !== LIFE_DECISION_LOG_VERSION) return fallback;
  const entries = Array.isArray(value.entries)
    ? value.entries
        .map((item, index) => sanitizeEntry(item, now, index))
        .filter((item): item is LifeDecisionRecord => item !== null)
        .slice(-LIFE_DECISION_LIMITS.entries)
    : [];
  return {
    version: LIFE_DECISION_LOG_VERSION,
    selfKey,
    entries,
    updatedAt: text(value.updatedAt, 40) || now,
  };
}

export function appendLifeDecision(
  log: LifeDecisionLog,
  input: LifeDecisionInput,
  now: string = new Date().toISOString(),
): LifeDecisionLog {
  const at = input.at ?? now;
  const record: LifeDecisionRecord = {
    id: uniqueId(log.entries.map((item) => item.id), at),
    at,
    actionId: input.actionId,
    outcome: input.outcome,
    score: typeof input.score === 'number' && Number.isFinite(input.score) ? round3(input.score) : null,
    reasons: (input.reasons ?? [])
      .map((item) => text(item, 40))
      .filter(Boolean)
      .slice(0, LIFE_DECISION_LIMITS.reasons),
    note: text(input.note, LIFE_DECISION_LIMITS.note) || null,
  };
  return {
    ...log,
    entries: [...log.entries, record].slice(-LIFE_DECISION_LIMITS.entries),
    updatedAt: at,
  };
}

/** 最近接受/完成过的动作（去重、最新在前），供评分层做重复抑制。 */
export function recentDecisionActionIds(log: LifeDecisionLog, limit = 5): LifeActionId[] {
  const out: LifeActionId[] = [];
  for (let index = log.entries.length - 1; index >= 0 && out.length < limit; index -= 1) {
    const entry = log.entries[index]!;
    if (entry.outcome === 'declined' || entry.outcome === 'interrupted') continue;
    if (!out.includes(entry.actionId)) out.push(entry.actionId);
  }
  return out;
}
