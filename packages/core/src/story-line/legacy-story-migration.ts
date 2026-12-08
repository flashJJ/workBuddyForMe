import {
  createStoryEventRepo,
  createStoryThreadRepo,
  type DatabaseInstance,
} from '@wbfm/database';
import { parseLegacyStoryState } from '@wbfm/shared/schemas';
import type { LegacyStoryState } from '@wbfm/shared/types';

export const LEGACY_STORY_KV_KEY = 'pet-script.story';
export const LEGACY_STORY_MIGRATION_ID = 'pet-script.story:v1';

export interface LegacyStoryMigrationSummary {
  scanned: number;
  events: number;
  threads: number;
  links: number;
  skipped: number;
  alreadyMigrated: boolean;
}

interface MigrationDeps {
  db: DatabaseInstance;
  now?: () => string;
}

interface RawKv {
  found: boolean;
  value: unknown;
  malformed: boolean;
}

function readKv(db: DatabaseInstance): RawKv {
  const row = db.prepare(`SELECT value FROM settings_kv WHERE key=?`)
    .get(LEGACY_STORY_KV_KEY) as { value: string } | undefined;
  if (!row) return { found: false, value: null, malformed: false };
  try {
    return { found: true, value: JSON.parse(row.value) as unknown, malformed: false };
  } catch {
    return { found: true, value: null, malformed: true };
  }
}

function isoFromMillis(value: number, fallback: string): string {
  if (!Number.isFinite(value) || value <= 0) return fallback;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? fallback : date.toISOString();
}

function previousSummary(summary: unknown): LegacyStoryMigrationSummary {
  const value = summary && typeof summary === 'object' ? summary as Record<string, unknown> : {};
  const count = (key: string) => typeof value[key] === 'number' ? value[key] as number : 0;
  return {
    scanned: count('scanned'), events: count('events'), threads: count('threads'),
    links: count('links'), skipped: count('skipped'), alreadyMigrated: true,
  };
}

function sceneIds(state: LegacyStoryState): string[] {
  const ids = state.recent.map((entry) => entry.sceneId);
  for (const thread of state.threads) ids.push(...thread.sceneIds);
  if (state.cliffhanger?.sceneId) ids.push(state.cliffhanger.sceneId);
  return [...new Set(ids)];
}

/**
 * 将旧演出 KV 投影到故事年表；不删除、不回写 settings_kv。
 * 成功标记与全部写入同事务；损坏 JSON 不写成功标记，修复后可重试。
 */
export function migrateLegacyStoryKv(deps: MigrationDeps): LegacyStoryMigrationSummary {
  const { db } = deps;
  const now = deps.now?.() ?? new Date().toISOString();
  const events = createStoryEventRepo(db);
  const threads = createStoryThreadRepo(db);
  const prior = threads.migration(LEGACY_STORY_MIGRATION_ID);
  if (prior) return previousSummary(prior.summary);

  const raw = readKv(db);
  if (!raw.found) {
    return { scanned: 0, events: 0, threads: 0, links: 0, skipped: 0, alreadyMigrated: false };
  }
  if (raw.malformed) {
    return { scanned: 1, events: 0, threads: 0, links: 0, skipped: 1, alreadyMigrated: false };
  }
  const parsed = parseLegacyStoryState(raw.value);
  const { state } = parsed;
  const summary: LegacyStoryMigrationSummary = {
    scanned: parsed.scanned, events: 0, threads: 0, links: 0,
    skipped: parsed.skipped, alreadyMigrated: false,
  };

  const run = db.transaction(() => {
    const owners = new Map<string, string[]>();
    const seenThreadIds = new Set<string>();
    for (const thread of state.threads) {
      if (seenThreadIds.has(thread.id)) { summary.skipped += 1; continue; }
      seenThreadIds.add(thread.id);
      const lastEventAt = thread.lastAt > 0 ? isoFromMillis(thread.lastAt, now) : null;
      const inserted = threads.insert({
        id: thread.id, title: thread.title,
        theme: thread.theme, tags: thread.tags, status: thread.status,
        cliffhanger: thread.cliffhanger, lastEventAt,
        sourceSceneIds: thread.sceneIds, legacyLastAt: thread.lastAt,
        migratedFrom: LEGACY_STORY_MIGRATION_ID, createdAt: now, updatedAt: now,
      }).inserted;
      if (inserted) summary.threads += 1;
      for (const sceneId of thread.sceneIds) {
        const list = owners.get(sceneId) ?? [];
        list.push(thread.id);
        owners.set(sceneId, list);
      }
    }

    const recent = new Map(state.recent.map((entry) => [entry.sceneId, entry]));
    for (const sceneId of sceneIds(state)) {
      const entry = recent.get(sceneId);
      const ownerIds = owners.get(sceneId) ?? [];
      const owner = state.threads.find((thread) => thread.id === ownerIds[0]);
      const at = entry?.at ?? owner?.lastAt ?? state.cliffhanger?.at ?? 0;
      const threadId = owner && threads.get(owner.id) ? owner.id : null;
      const occurredAt = isoFromMillis(at, now);
      const result = events.insert({
        id: `performance:${sceneId}`, sourceType: 'performance',
        sourceKey: `performance:${sceneId}`, sourceEventId: sceneId,
        sceneId, threadId, eventType: 'scene',
        title: entry?.theme || owner?.title || owner?.theme || sceneId,
        theme: entry?.theme ?? owner?.theme ?? '',
        tags: entry?.tags ?? owner?.tags ?? [],
        cliffhanger: state.cliffhanger?.sceneId === sceneId ? state.cliffhanger.text : null,
        occurredAt, createdAt: now, updatedAt: now,
      });
      if (result.inserted) summary.events += 1;
      if (threadId && !result.event.threadId) {
        if (events.setThread(result.event.id, threadId, now)) summary.links += 1;
      } else if (result.inserted && threadId) {
        summary.links += 1;
      }
      if (threadId) threads.touchFromEvent(threadId, occurredAt, now);
    }
    threads.markMigrated(LEGACY_STORY_MIGRATION_ID, now, summary);
  });
  run();
  return summary;
}
