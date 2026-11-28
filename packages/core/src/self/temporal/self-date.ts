import { createSelfRepository } from '@wbfm/database';
import { ApiError } from '@wbfm/shared/errors';
import {
  SELF_DATE_LEAD_DAYS_MAX,
  SELF_DATE_MAX_TOTAL,
  SELF_DATE_TITLE_MAX_CHARS,
} from '@wbfm/shared/constants';
import {
  SELF_DATE_KINDS,
  type SelfDateInput,
  type SelfDateKind,
  type SelfDateView,
} from '@wbfm/shared/types';
import type { ServiceDeps } from '../../services/base/deps';
import { recordSelfEvent } from '../self-audit';
import { resolveSelfKey } from '../self-key';
import {
  formatLocalDateLabel,
  isValidMonthDay,
} from './self-date-math';
import {
  compareSelfDateViews,
  nextSelfDateOccurrence,
  toSelfDateView,
} from './self-date-occurrence';

export { nextSelfDateOccurrence, toSelfDateView } from './self-date-occurrence';

/**
 * v5.10 纪念日：CRUD、面板视图与提醒窗口。
 * 只支持公历按年重复；未来起始年之前不参与提醒与临近展示。
 */

export interface SelfDateContext {
  selfKey?: string;
  now?: Date;
}

function fail(message: string, reason = 'invalid'): never {
  throw ApiError.validation(message, { reason });
}

function normalizeSelfKey(deps: ServiceDeps, context: SelfDateContext): string {
  return context.selfKey ?? resolveSelfKey(deps);
}

function checkKind(kind: unknown): SelfDateKind {
  if (!(SELF_DATE_KINDS as readonly string[]).includes(String(kind))) {
    fail('纪念日类别不正确');
  }
  return kind as SelfDateKind;
}

function checkTitle(value: unknown): string {
  const title = typeof value === 'string' ? value.trim() : '';
  if (!title) fail('纪念日名称不能为空');
  if (title.length > SELF_DATE_TITLE_MAX_CHARS) {
    fail(`纪念日名称最多 ${SELF_DATE_TITLE_MAX_CHARS} 字`);
  }
  return title;
}

function checkMonthDay(month: unknown, day: unknown): { month: number; day: number } {
  if (!isValidMonthDay(Number(month), Number(day))) fail('纪念日日期不合法');
  return { month: Number(month), day: Number(day) };
}

function checkYear(value: unknown, now: Date): number | null {
  if (value === null || value === undefined) return null;
  if (!Number.isInteger(value)) fail('纪念日年份不合法');
  const year = Number(value);
  if (year < 1900 || year > now.getFullYear() + 1) fail('纪念日年份不合法');
  return year;
}

function checkLeadDays(value: unknown): number {
  if (value === undefined) return 1;
  if (!Number.isInteger(value) || Number(value) < 0 || Number(value) > SELF_DATE_LEAD_DAYS_MAX) {
    fail(`提前提醒天数需在 0–${SELF_DATE_LEAD_DAYS_MAX} 之间`);
  }
  return Number(value);
}

export function listSelfDateViews(deps: ServiceDeps, context: SelfDateContext = {}): SelfDateView[] {
  const selfKey = normalizeSelfKey(deps, context);
  const now = context.now ?? new Date();
  return createSelfRepository(deps.db)
    .dates.list(selfKey)
    .map((date) => toSelfDateView(date, now))
    .sort(compareSelfDateViews);
}

export function getSelfDateView(
  deps: ServiceDeps,
  id: string,
  context: SelfDateContext = {},
): SelfDateView | null {
  const date = createSelfRepository(deps.db).dates.findById(id);
  if (!date || date.selfKey !== normalizeSelfKey(deps, context)) return null;
  return toSelfDateView(date, context.now ?? new Date());
}

export function createSelfDate(
  deps: ServiceDeps,
  input: SelfDateInput,
  context: SelfDateContext = {},
): SelfDateView {
  const selfKey = normalizeSelfKey(deps, context);
  const now = context.now ?? new Date();
  const repo = createSelfRepository(deps.db);
  if (repo.dates.count(selfKey) >= SELF_DATE_MAX_TOTAL) {
    fail(`纪念日最多 ${SELF_DATE_MAX_TOTAL} 条`, 'limit');
  }
  repo.profile.ensure({ selfKey, displayName: '她' });
  const kind = checkKind(input.kind ?? 'custom');
  const title = checkTitle(input.title);
  const { month, day } = checkMonthDay(input.month, input.day);
  const year = checkYear(input.year, now);
  const leadDays = checkLeadDays(input.leadDays);
  const date = repo.dates.add({
    selfKey,
    kind,
    title,
    month,
    day,
    year,
    leadDays,
    enabled: input.enabled !== false,
  });
  recordSelfEvent(deps, {
    selfKey,
    actor: 'user',
    action: 'date.create',
    targetKind: 'date',
    targetId: date.id,
    summary: title,
    at: now.toISOString(),
  });
  return toSelfDateView(date, now);
}

export interface SelfDatePatch {
  kind?: SelfDateKind;
  title?: string;
  month?: number;
  day?: number;
  year?: number | null;
  leadDays?: number;
  enabled?: boolean;
}

export function updateSelfDate(
  deps: ServiceDeps,
  id: string,
  patch: SelfDatePatch,
  context: SelfDateContext = {},
): SelfDateView | null {
  const selfKey = normalizeSelfKey(deps, context);
  const now = context.now ?? new Date();
  const repo = createSelfRepository(deps.db);
  const current = repo.dates.findById(id);
  if (!current || current.selfKey !== selfKey) return null;

  const next = {
    kind: patch.kind === undefined ? current.kind : checkKind(patch.kind),
    title: patch.title === undefined ? current.title : checkTitle(patch.title),
    month: patch.month === undefined ? current.month : Number(patch.month),
    day: patch.day === undefined ? current.day : Number(patch.day),
    year: patch.year === undefined ? current.year : checkYear(patch.year, now),
    leadDays: patch.leadDays === undefined ? current.leadDays : checkLeadDays(patch.leadDays),
    enabled: patch.enabled === undefined ? current.enabled : patch.enabled,
  };
  const monthDay = checkMonthDay(next.month, next.day);
  const updated = repo.dates.update(id, {
    kind: next.kind,
    title: next.title,
    month: monthDay.month,
    day: monthDay.day,
    year: next.year,
    leadDays: next.leadDays,
    enabled: next.enabled,
  });
  if (!updated) return null;
  recordSelfEvent(deps, {
    selfKey,
    actor: 'user',
    action: 'date.update',
    targetKind: 'date',
    targetId: id,
    summary: updated.title,
    at: now.toISOString(),
  });
  return toSelfDateView(updated, now);
}

export function deleteSelfDate(
  deps: ServiceDeps,
  id: string,
  context: SelfDateContext = {},
): boolean {
  const selfKey = normalizeSelfKey(deps, context);
  const repo = createSelfRepository(deps.db);
  const current = repo.dates.findById(id);
  if (!current || current.selfKey !== selfKey) return false;
  const removed = repo.dates.remove(id);
  if (removed) {
    recordSelfEvent(deps, {
      selfKey,
      actor: 'user',
      action: 'date.delete',
      targetKind: 'date',
      targetId: id,
      summary: current.title,
    });
  }
  return removed;
}

/** 命中提醒窗口、且本年未提醒的最近一条 */
export function findDueSelfDate(
  deps: ServiceDeps,
  context: SelfDateContext = {},
): SelfDateView | null {
  const now = context.now ?? new Date();
  return (
    listSelfDateViews(deps, { ...context, now }).find(
      (date) =>
        date.enabled &&
        date.daysUntil !== null &&
        date.daysUntil <= date.leadDays &&
        date.lastAnnouncedOn !== date.nextOn,
    ) ?? null
  );
}

export function markSelfDateAnnounced(deps: ServiceDeps, id: string, on: string): void {
  createSelfRepository(deps.db).dates.markAnnounced(id, on);
}

export function buildSelfDatePrompt(date: SelfDateView, now: Date): string {
  const ordinal = date.ordinal === null ? '' : `（第 ${date.ordinal} 个）`;
  if (date.daysUntil === 0) {
    return (
      `【今天是特别的日子】今天是 ${formatLocalDateLabel(now)}，是「${date.title}」${ordinal}。` +
      '用一句自然的话提起，不列清单、不执行任务。'
    );
  }
  return (
    `【快到了】还有 ${date.daysUntil ?? 0} 天是「${date.title}」${ordinal}。` +
    '可以轻轻提一句，不要催，也不要现在准备礼物或任务。'
  );
}
