import {
  SELF_DATE_LEAD_DAYS_MAX,
  SELF_DATE_TITLE_MAX_CHARS,
  SELF_DESIRE_MAX_CHARS,
  SELF_MEMORY_MAX_CHARS,
  SELF_NARRATIVE_MAX_CHARS,
  SELF_ORIGIN_MAX_CHARS,
  SELF_STRATEGY_MAX_CONFIDENCE,
  SELF_STRATEGY_MIN_CONFIDENCE,
  SELF_STRATEGY_STATEMENT_MAX_CHARS,
} from '@wbfm/shared/constants';
import { clamp } from '@wbfm/shared';
import {
  SELF_DATE_KINDS,
  SELF_DESIRE_KINDS,
  SELF_MEMORY_KINDS,
  SELF_MEMORY_SOURCES,
  SELF_STRATEGY_DOMAINS,
  type SelfDateKind,
  type SelfDesireKind,
  type SelfMemoryKind,
  type SelfMemorySource,
  type SelfStrategyDomain,
} from '@wbfm/shared/types';
import { isValidMonthDay } from '../temporal/self-date-math';

/**
 * v5.9 导入校验与逐条裁剪（从 self-import 拆出守行数门禁）：
 * 只接受本应用导出格式；任何字段不合法就丢弃该条，不因单条脏数据拒绝整份文件。
 */

export type SelfImportErrorReason = 'format' | 'version' | 'selfKey' | 'too_large';

export interface SelfImportProfileInput {
  displayName?: string;
  selfReference?: string | null;
  origin?: string | null;
  narrative?: string;
  narrativeVersion?: number;
  originStoryAt?: string | null;
  traits: string[];
  likes: string[];
  dislikes: string[];
  boundaries: string[];
}

export interface SelfImportMemoryInput {
  kind: SelfMemoryKind;
  content: string;
  importance: number;
  confidence: number;
  status: 'active' | 'candidate';
  source: SelfMemorySource;
  subjectKey: string | null;
  occurredAt: string | null;
}

export interface SelfImportDesireInput {
  kind: SelfDesireKind;
  content: string;
  intensity: number;
}

export interface SelfImportStrategyInput {
  domain: SelfStrategyDomain;
  key: string;
  statement: string;
  confidence: number;
}

export interface SelfImportDateInput {
  kind: SelfDateKind;
  title: string;
  month: number;
  day: number;
  year: number | null;
  leadDays: number;
  enabled: boolean;
}

export interface SelfImportEnvelope {
  sourceSelfKey: string;
  sourceDisplayName: string | null;
  profile: SelfImportProfileInput | null;
  memories: SelfImportMemoryInput[];
  desires: SelfImportDesireInput[];
  strategies: SelfImportStrategyInput[];
  dates: SelfImportDateInput[];
}

export type SelfImportValidation =
  | { ok: true; envelope: SelfImportEnvelope }
  | { ok: false; reason: SelfImportErrorReason };

const LIST_MAX_ITEMS = 8;
const LIST_ITEM_MAX_CHARS = 40;
const KEY_MAX_CHARS = 40;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function text(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, max);
}

/** 严格长度：超限整条拒绝（导入不静默截断用户内容） */
function boundedText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > max) return null;
  return trimmed;
}

/** 未知输入先做有限数校验再钳制；非有限数回落 fallback（与 clamp 语义不同，故单独命名） */
function clampFinite(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? clamp(value, min, max) : fallback;
}

function list(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => text(item, LIST_ITEM_MAX_CHARS))
    .filter((item): item is string => Boolean(item))
    .slice(0, LIST_MAX_ITEMS);
}

export function sanitizeProfile(raw: unknown): SelfImportProfileInput | null {
  if (!isRecord(raw)) return null;
  const narrative = typeof raw.narrative === 'string' ? raw.narrative.trim() : '';
  return {
    displayName: text(raw.displayName, 30) ?? undefined,
    selfReference:
      raw.selfReference === null ? null : (text(raw.selfReference, 20) ?? undefined),
    origin: raw.origin === null ? null : (text(raw.origin, SELF_ORIGIN_MAX_CHARS) ?? undefined),
    narrative: narrative ? narrative.slice(0, SELF_NARRATIVE_MAX_CHARS) : undefined,
    narrativeVersion:
      typeof raw.narrativeVersion === 'number' && raw.narrativeVersion >= 1
        ? Math.floor(raw.narrativeVersion)
        : undefined,
    originStoryAt: typeof raw.originStoryAt === 'string' ? raw.originStoryAt : null,
    traits: list(raw.traits),
    likes: list(raw.likes),
    dislikes: list(raw.dislikes),
    boundaries: list(raw.boundaries),
  };
}

export function sanitizeMemory(raw: unknown): SelfImportMemoryInput | null {
  if (!isRecord(raw)) return null;
  const kind = raw.kind as SelfMemoryKind;
  if (!(SELF_MEMORY_KINDS as readonly string[]).includes(kind)) return null;
  const content = boundedText(raw.content, SELF_MEMORY_MAX_CHARS);
  if (!content) return null;
  const status = raw.status === 'candidate' ? 'candidate' : 'active';
  const source = (SELF_MEMORY_SOURCES as readonly string[]).includes(String(raw.source))
    ? (raw.source as SelfMemorySource)
    : 'extract';
  return {
    kind,
    content,
    importance: clampFinite(raw.importance, 0, 1, 0.5),
    confidence: clampFinite(raw.confidence, 0, 1, 0.6),
    status,
    source,
    subjectKey: text(raw.subjectKey, KEY_MAX_CHARS),
    occurredAt: typeof raw.occurredAt === 'string' ? raw.occurredAt : null,
  };
}

export function sanitizeDesire(raw: unknown): SelfImportDesireInput | null {
  if (!isRecord(raw)) return null;
  const kind = raw.kind as SelfDesireKind;
  if (!(SELF_DESIRE_KINDS as readonly string[]).includes(kind)) return null;
  if (raw.status !== undefined && raw.status !== 'open') return null;
  const content = boundedText(raw.content, SELF_DESIRE_MAX_CHARS);
  if (!content) return null;
  return { kind, content, intensity: clampFinite(raw.intensity, 0, 1, 0.5) };
}

export function sanitizeStrategy(raw: unknown): SelfImportStrategyInput | null {
  if (!isRecord(raw)) return null;
  const domain = raw.domain as SelfStrategyDomain;
  if (!(SELF_STRATEGY_DOMAINS as readonly string[]).includes(domain)) return null;
  if (raw.status !== undefined && raw.status !== 'active') return null;
  const key = text(raw.key, KEY_MAX_CHARS);
  const statement = boundedText(raw.statement, SELF_STRATEGY_STATEMENT_MAX_CHARS);
  if (!key || !statement) return null;
  return {
    domain,
    key,
    statement,
    confidence: clampFinite(
      raw.confidence,
      SELF_STRATEGY_MIN_CONFIDENCE,
      SELF_STRATEGY_MAX_CONFIDENCE,
      0.5,
    ),
  };
}

export function sanitizeDate(raw: unknown): SelfImportDateInput | null {
  if (!isRecord(raw)) return null;
  const kind = raw.kind === undefined ? 'custom' : (raw.kind as SelfDateKind);
  if (!(SELF_DATE_KINDS as readonly string[]).includes(kind)) return null;
  const title = boundedText(raw.title, SELF_DATE_TITLE_MAX_CHARS);
  const month = Number(raw.month);
  const day = Number(raw.day);
  if (!title || !isValidMonthDay(month, day)) return null;
  const maxYear = new Date().getFullYear() + 1;
  const year =
    typeof raw.year === 'number' &&
    Number.isInteger(raw.year) &&
    raw.year >= 1900 &&
    raw.year <= maxYear
      ? raw.year
      : null;
  const leadDays =
    typeof raw.leadDays === 'number' && Number.isInteger(raw.leadDays)
      ? Math.min(SELF_DATE_LEAD_DAYS_MAX, Math.max(0, raw.leadDays))
      : 1;
  return {
    kind,
    title,
    month,
    day,
    year,
    leadDays,
    enabled: raw.enabled !== false,
  };
}
