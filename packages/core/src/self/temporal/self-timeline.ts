import { createRelationshipMilestoneRepository, createSelfRepository } from '@wbfm/database';
import {
  SELF_TIMELINE_MAX_LIMIT,
  SELF_TIMELINE_MEMORY_MIN_IMPORTANCE,
  SELF_TIMELINE_MEMORY_SCAN,
  SELF_TIMELINE_PAGE_SIZE,
} from '@wbfm/shared/constants';
import type { SelfTimelineEntry } from '@wbfm/shared/types';
import type { ServiceDeps } from '../../services/base/deps';
import { SELF_MILESTONE_LABELS } from './self-milestone-labels';

/**
 * v5.10 时间线：只读聚合档案、关系里程碑、纪念日与高重要度记忆。
 * 不新增时间线表；来源删除后条目自然消失。
 */

export interface SelfTimelinePage {
  entries: SelfTimelineEntry[];
  total: number;
  nextOffset: number | null;
}

export interface SelfTimelineOptions {
  selfKey: string;
  limit?: number;
  offset?: number;
}

export function buildSelfTimeline(
  deps: ServiceDeps,
  options: SelfTimelineOptions,
): SelfTimelinePage {
  const repo = createSelfRepository(deps.db);
  const profile = repo.profile.find(options.selfKey);
  if (!profile) return { entries: [], total: 0, nextOffset: null };

  const entries: SelfTimelineEntry[] = [
    {
      id: `profile:${profile.id}`,
      kind: 'profile',
      at: profile.createdAt,
      title: '她来到你身边',
      refKind: 'profile',
      refId: profile.id,
    },
  ];

  // v5.12：里程碑跨所有助手，按 key 取最早一次，避免多助手重复条目
  const achievedByKey = new Map<string, string>();
  for (const milestone of createRelationshipMilestoneRepository(deps.db).listAll()) {
    const current = achievedByKey.get(milestone.milestoneKey);
    if (!current || milestone.achievedAt < current) {
      achievedByKey.set(milestone.milestoneKey, milestone.achievedAt);
    }
  }
  for (const [milestoneKey, achievedAt] of achievedByKey) {
    const label = SELF_MILESTONE_LABELS[milestoneKey];
    if (!label) continue;
    entries.push({
      id: `milestone:${milestoneKey}`,
      kind: 'milestone',
      at: achievedAt,
      title: label,
      refKind: 'milestone',
      refId: milestoneKey,
    });
  }

  for (const date of repo.dates.list(options.selfKey)) {
    entries.push({
      id: `date:${date.id}`,
      kind: 'date',
      at: date.createdAt,
      title: `记下了「${date.title}」`,
      refKind: 'date',
      refId: date.id,
    });
  }

  for (const memory of repo.memories.list(options.selfKey, {
    status: 'active',
    limit: SELF_TIMELINE_MEMORY_SCAN,
  })) {
    if (memory.importance < SELF_TIMELINE_MEMORY_MIN_IMPORTANCE) continue;
    entries.push({
      id: `memory:${memory.id}`,
      kind: 'memory',
      at: memory.occurredAt ?? memory.createdAt,
      title: memory.content,
      refKind: 'memory',
      refId: memory.id,
    });
  }

  entries.sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id));
  const limit = Math.min(
    Math.max(Math.trunc(options.limit ?? SELF_TIMELINE_PAGE_SIZE), 1),
    SELF_TIMELINE_MAX_LIMIT,
  );
  const offset = Math.max(Math.trunc(options.offset ?? 0), 0);
  const page = entries.slice(offset, offset + limit);
  return {
    entries: page,
    total: entries.length,
    nextOffset: offset + page.length < entries.length ? offset + page.length : null,
  };
}
