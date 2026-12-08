import { MOTION_MOODS, type MotionMood } from '../../media/motion-asset';
import type {
  LegacyStoryParseResult,
  LegacyStoryRecentEntry,
  LegacyStoryState,
  LegacyStoryThread,
} from '../../../types/story-line/legacy';

const MAX_THREADS = 8;
const MAX_RECENT = 20;
const MAX_TAGS = 30;

function strings(value: unknown, max: number): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .slice(0, max);
}

function numberOr(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function sanitizeMoods(value: unknown): LegacyStoryRecentEntry['moods'] {
  if (!Array.isArray(value)) return undefined;
  const moods = value
    .filter((item): item is MotionMood =>
      typeof item === 'string' && (MOTION_MOODS as readonly string[]).includes(item))
    .slice(0, 2);
  return moods.length > 0 ? moods : undefined;
}

function sanitizeHours(value: unknown): { from: number; to: number }[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const hours = value.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const { from, to } = item as Record<string, unknown>;
    if (![from, to].every((n) => typeof n === 'number' && Number.isInteger(n))) return [];
    if ((from as number) < 0 || (from as number) > 23 || (to as number) < 0 || (to as number) > 23) return [];
    return [{ from: from as number, to: to as number }];
  }).slice(0, 1);
  return hours.length > 0 ? hours : undefined;
}

/** 坏数据/旧版本回落安全子集；skipped 只统计被丢弃的整行，不统计字段默认值。 */
export function parseLegacyStoryState(raw: unknown): LegacyStoryParseResult {
  const value = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  const rawThreads = Array.isArray(value.threads) ? value.threads.slice(0, MAX_THREADS) : [];
  const rawRecent = Array.isArray(value.recent) ? value.recent.slice(0, MAX_RECENT) : [];
  const threads: LegacyStoryThread[] = [];
  const recent: LegacyStoryRecentEntry[] = [];
  let skipped = 0;

  for (const item of rawThreads) {
    if (!item || typeof item !== 'object') { skipped += 1; continue; }
    const row = item as Record<string, unknown>;
    if (typeof row.id !== 'string' || row.id.length === 0) { skipped += 1; continue; }
    threads.push({
      id: row.id,
      title: typeof row.title === 'string' ? row.title : '',
      theme: typeof row.theme === 'string' ? row.theme : '',
      tags: strings(row.tags, 8),
      cliffhanger: typeof row.cliffhanger === 'string' ? row.cliffhanger : null,
      sceneIds: strings(row.sceneIds, 20),
      lastAt: numberOr(row.lastAt),
      status: row.status === 'open' ? 'open' : 'closed',
    });
  }

  for (const item of rawRecent) {
    if (!item || typeof item !== 'object') { skipped += 1; continue; }
    const row = item as Record<string, unknown>;
    if (typeof row.sceneId !== 'string' || row.sceneId === '') { skipped += 1; continue; }
    const moods = sanitizeMoods(row.moods);
    const hours = sanitizeHours(row.hours);
    recent.push({
      sceneId: row.sceneId,
      theme: typeof row.theme === 'string' ? row.theme : '',
      tags: strings(row.tags, 8),
      props: strings(row.props, 8),
      linePools: strings(row.linePools, 6),
      at: numberOr(row.at),
      ...(moods ? { moods } : {}),
      ...(hours ? { hours } : {}),
    });
  }

  const cliff = value.cliffhanger as Record<string, unknown> | null | undefined;
  const cliffValid = Boolean(cliff && typeof cliff.text === 'string' && cliff.text.trim());
  if (cliff && !cliffValid) skipped += 1;
  const state: LegacyStoryState = {
    threads,
    recent,
    cliffhanger: cliffValid ? {
      text: cliff!.text as string,
      sceneId: typeof cliff!.sceneId === 'string' ? cliff!.sceneId : '',
      at: numberOr(cliff!.at),
    } : null,
    usedTags: strings(value.usedTags, MAX_TAGS),
  };
  return { state, scanned: rawThreads.length + rawRecent.length + (cliff ? 1 : 0), skipped };
}

export function resolveLegacyStoryState(raw: unknown): LegacyStoryState {
  return parseLegacyStoryState(raw).state;
}
