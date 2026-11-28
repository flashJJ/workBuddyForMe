import { createSelfRepository } from '@wbfm/database';
import { SELF_DATE_MAX_TOTAL, SELF_STRATEGY_MAX_ACTIVE } from '@wbfm/shared/constants';
import type { SelfImportResult } from '@wbfm/shared/types';
import type { ServiceDeps } from '../../services/base/deps';
import { recordSelfEvent } from '../self-audit';
import { ensureSelfProfile } from '../self-profile';
import { resolveSelfKey } from '../self-key';
import type { SelfImportEnvelope } from './self-import';

/**
 * v5.9 导入落库：
 * - 空白档案：整份导入（名字/自称/来历/叙事）；
 * - 非空档案：只补空缺与清单并集，绝不覆盖本地叙事与名字；
 * - 记忆/心愿/策略按主体键或内容去重，重复文件幂等。
 */

/** 内容去重的时间下界：表示「任何时间」 */
const EPOCH = '1970-01-01T00:00:00.000Z';

function mergeList(local: string[], incoming: string[]): string[] {
  const merged: string[] = [];
  for (const item of [...local, ...incoming]) {
    const value = item.trim();
    if (value && !merged.includes(value)) merged.push(value);
    if (merged.length >= 8) break;
  }
  return merged;
}

function sameList(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((item, index) => item === b[index]);
}

export function applySelfImport(
  deps: ServiceDeps,
  envelope: SelfImportEnvelope,
  options: { selfKey?: string } = {},
): SelfImportResult {
  const selfKey = options.selfKey ?? resolveSelfKey(deps);
  const repo = createSelfRepository(deps.db);
  const ensured = ensureSelfProfile(deps, { selfKey });
  const profile = ensured.profile;
  const isEmpty =
    profile.narrative === '' && !profile.originStoryAt && repo.memories.countByStatus(selfKey).total === 0;

  let profileUpdated = false;
  const incoming = envelope.profile;
  if (incoming) {
    if (isEmpty) {
      const patch: Parameters<typeof repo.profile.update>[1] = {};
      if (incoming.displayName) patch.displayName = incoming.displayName;
      if (incoming.selfReference !== undefined) patch.selfReference = incoming.selfReference;
      if (incoming.origin) patch.origin = incoming.origin;
      if (incoming.traits.length) patch.traits = incoming.traits;
      if (incoming.likes.length) patch.likes = incoming.likes;
      if (incoming.dislikes.length) patch.dislikes = incoming.dislikes;
      if (incoming.boundaries.length) patch.boundaries = incoming.boundaries;
      if (Object.keys(patch).length > 0) {
        repo.profile.update(selfKey, patch);
        profileUpdated = true;
      }
      if (incoming.origin) {
        repo.profile.setOriginStory(
          selfKey,
          incoming.origin,
          incoming.originStoryAt ?? new Date().toISOString(),
        );
        profileUpdated = true;
      }
      if (incoming.narrative) {
        repo.profile.setNarrative(
          selfKey,
          incoming.narrative,
          Math.max(1, incoming.narrativeVersion ?? 1),
        );
        profileUpdated = true;
      }
    } else {
      const patch: Parameters<typeof repo.profile.update>[1] = {};
      if (!profile.origin && incoming.origin) patch.origin = incoming.origin;
      const traits = mergeList(profile.traits, incoming.traits);
      if (!sameList(traits, profile.traits)) patch.traits = traits;
      const likes = mergeList(profile.likes, incoming.likes);
      if (!sameList(likes, profile.likes)) patch.likes = likes;
      const dislikes = mergeList(profile.dislikes, incoming.dislikes);
      if (!sameList(dislikes, profile.dislikes)) patch.dislikes = dislikes;
      const boundaries = mergeList(profile.boundaries, incoming.boundaries);
      if (!sameList(boundaries, profile.boundaries)) patch.boundaries = boundaries;
      if (Object.keys(patch).length > 0) {
        repo.profile.update(selfKey, patch);
        profileUpdated = true;
      }
    }
  }

  const imported = { memories: 0, desires: 0, strategies: 0, dates: 0 };
  const skipped = { memories: 0, desires: 0, strategies: 0, dates: 0 };

  const seenSubjects = new Set<string>();
  const seenContents = new Set<string>();
  for (const memory of envelope.memories) {
    if (memory.subjectKey) {
      const existed = repo.memories.findActiveBySubject(selfKey, memory.subjectKey);
      if (existed || seenSubjects.has(memory.subjectKey)) {
        skipped.memories += 1;
        continue;
      }
    }
    const duplicated = repo.memories.findRecentByContent(selfKey, memory.content, EPOCH);
    if (duplicated || seenContents.has(memory.content)) {
      skipped.memories += 1;
      continue;
    }
    repo.memories.add({
      selfKey,
      kind: memory.kind,
      content: memory.content,
      importance: memory.importance,
      confidence: memory.confidence,
      status: memory.status,
      source: memory.source,
      subjectKey: memory.subjectKey,
      occurredAt: memory.occurredAt,
      reviewRequired: memory.status === 'candidate',
    });
    if (memory.subjectKey) seenSubjects.add(memory.subjectKey);
    seenContents.add(memory.content);
    imported.memories += 1;
  }

  const openContents = new Set(
    repo.desires
      .list(selfKey, { status: 'open', limit: 200 })
      .map((desire) => desire.content),
  );
  for (const desire of envelope.desires) {
    if (openContents.has(desire.content)) {
      skipped.desires += 1;
      continue;
    }
    repo.desires.add({
      selfKey,
      kind: desire.kind,
      content: desire.content,
      intensity: desire.intensity,
      source: 'manual',
    });
    openContents.add(desire.content);
    imported.desires += 1;
  }

  for (const strategy of envelope.strategies) {
    if (repo.strategies.findByKey(selfKey, strategy.domain, strategy.key)) {
      skipped.strategies += 1;
      continue;
    }
    repo.strategies.upsert({
      selfKey,
      domain: strategy.domain,
      key: strategy.key,
      statement: strategy.statement,
      confidence: strategy.confidence,
    });
    imported.strategies += 1;
  }
  while (repo.strategies.countActive(selfKey) > SELF_STRATEGY_MAX_ACTIVE) {
    if (!repo.strategies.retireWeakest(selfKey)) break;
  }

  const existingDates = repo.dates.list(selfKey);
  const dateKeys = new Set(
    existingDates.map((date) => `${date.title}|${date.month}|${date.day}`),
  );
  let dateTotal = existingDates.length;
  for (const date of envelope.dates) {
    const key = `${date.title}|${date.month}|${date.day}`;
    if (dateKeys.has(key) || dateTotal >= SELF_DATE_MAX_TOTAL) {
      skipped.dates += 1;
      continue;
    }
    repo.dates.add({
      selfKey,
      kind: date.kind,
      title: date.title,
      month: date.month,
      day: date.day,
      year: date.year,
      leadDays: date.leadDays,
      enabled: date.enabled,
    });
    dateKeys.add(key);
    dateTotal += 1;
    imported.dates += 1;
  }

  recordSelfEvent(deps, {
    selfKey,
    actor: 'user',
    action: 'import',
    targetKind: 'profile',
    targetId: profile.id,
    summary:
      `导入自我数据：记忆 ${imported.memories}、心愿 ${imported.desires}、` +
      `策略 ${imported.strategies}、纪念日 ${imported.dates}（跳过 ${
        skipped.memories + skipped.desires + skipped.strategies + skipped.dates
      }）`,
  });

  return {
    sourceSelfKey: envelope.sourceSelfKey,
    imported,
    skipped,
    profileUpdated,
  };
}
