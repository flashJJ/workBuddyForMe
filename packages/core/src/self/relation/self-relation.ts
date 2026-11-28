import {
  createAssistantRepository,
  createEmotionEventRepository,
  createRelationshipMilestoneRepository,
  createSelfRepository,
} from '@wbfm/database';
import {
  SELF_MEMORY_MAX_CHARS,
  SELF_RELATION_DAILY_MAX,
  SELF_RELATION_IMPORTANCE,
  SELF_RELATION_MIN_INTENSITY,
} from '@wbfm/shared/constants';
import type { SelfMemory } from '@wbfm/shared/types';
import type { ServiceDeps } from '../../services/base/deps';
import { createSettingsService } from '../../services/settings/settings-service';
import { recordSelfEvent } from '../self-audit';
import { resolveSelfKey } from '../self-key';

/**
 * v5.9 关系/情绪写入自我记忆：
 * - 只读既有里程碑与情绪事件，不重算任何数值；
 * - 每日最多 1 条，subjectKey 永久去重；
 * - 来源不可识别（未知 key、强度不足）时静默跳过。
 */

const MILESTONE_LABELS: Record<string, string> = {
  day_1: '我们认识的第一天',
  day_30: '我们一起走过了三十天',
  day_100: '我们一起走过了一百天',
  day_365: '我们一起走过了一年',
  collab_10: '我们一起完成了十件事',
  collab_50: '我们一起完成了五十件事',
};

const EVENT_LABELS: Record<string, string> = {
  praise: '他夸我的那一刻',
  comfort: '他安慰我的那一刻',
  level_up: '我们的关系更近了一点',
};

export type SelfRelationReason =
  | 'ok'
  | 'disabled'
  | 'no-profile'
  | 'daily-limit'
  | 'no-source'
  | 'duplicate';

export interface SelfRelationResult {
  memory: SelfMemory | null;
  reason: SelfRelationReason;
}

function clip(text: string): string {
  return text.trim().slice(0, SELF_MEMORY_MAX_CHARS);
}

/** 当天已写入的关系记忆条数（以 occurredAt 优先，便于测试注入时间） */
function relationCountToday(
  repo: ReturnType<typeof createSelfRepository>,
  selfKey: string,
  now: Date,
): number {
  const day = now.toISOString().slice(0, 10);
  return repo.memories
    .list(selfKey, { status: 'active', limit: 200 })
    .filter((memory) => memory.source === 'relation')
    .filter((memory) => (memory.occurredAt ?? memory.createdAt).startsWith(day)).length;
}

export function runSelfRelationWrite(
  deps: ServiceDeps,
  options: { selfKey?: string; now?: Date } = {},
): SelfRelationResult {
  const now = options.now ?? new Date();
  const settings = createSettingsService(deps).get();
  if (settings.selfMemoryEnabled === false) return { memory: null, reason: 'disabled' };

  const selfKey = options.selfKey ?? resolveSelfKey(deps);
  const repo = createSelfRepository(deps.db);
  const profile = repo.profile.find(selfKey);
  if (!profile || profile.status !== 'active') return { memory: null, reason: 'no-profile' };
  if (relationCountToday(repo, selfKey, now) >= SELF_RELATION_DAILY_MAX) {
    return { memory: null, reason: 'daily-limit' };
  }

  const assistants = createAssistantRepository(deps.db).list();
  const assistant = assistants.find((item) => item.memoryEnabled) ?? assistants[0];
  if (!assistant) return { memory: null, reason: 'no-source' };

  const milestones = createRelationshipMilestoneRepository(deps.db)
    .findByAssistant(assistant.id)
    .slice()
    .sort((a, b) => b.achievedAt.localeCompare(a.achievedAt));
  let duplicate = false;
  for (const milestone of milestones) {
    const label = MILESTONE_LABELS[milestone.milestoneKey];
    if (!label) continue;
    const subjectKey = `relation:milestone:${milestone.milestoneKey}`;
    if (repo.memories.findBySubject(selfKey, subjectKey)) {
      duplicate = true;
      continue;
    }
    const memory = repo.memories.add({
      selfKey,
      kind: 'experience',
      content: clip(`我记得${label}，我把它记下来了。`),
      importance: SELF_RELATION_IMPORTANCE,
      confidence: 0.85,
      source: 'relation',
      subjectKey,
      occurredAt: now.toISOString(),
    });
    recordSelfEvent(deps, {
      selfKey,
      actor: 'self',
      action: 'memory.relation',
      targetKind: 'memory',
      targetId: memory.id,
      summary: memory.content,
    });
    return { memory, reason: 'ok' };
  }

  const events = createEmotionEventRepository(deps.db)
    .listByAssistant(assistant.id, 20)
    .slice()
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  for (const event of events) {
    const label = EVENT_LABELS[event.type];
    if (!label) continue;
    const intensity = event.intensity ?? 0;
    if (event.type !== 'level_up' && intensity < SELF_RELATION_MIN_INTENSITY) continue;
    const subjectKey = `relation:event:${event.id}`;
    if (repo.memories.findBySubject(selfKey, subjectKey)) {
      duplicate = true;
      continue;
    }
    const memory = repo.memories.add({
      selfKey,
      kind: 'experience',
      content: clip(`我记得${label}，我有点高兴。`),
      importance: SELF_RELATION_IMPORTANCE,
      confidence: 0.85,
      source: 'relation',
      subjectKey,
      occurredAt: now.toISOString(),
    });
    recordSelfEvent(deps, {
      selfKey,
      actor: 'self',
      action: 'memory.relation',
      targetKind: 'memory',
      targetId: memory.id,
      summary: memory.content,
    });
    return { memory, reason: 'ok' };
  }

  return { memory: null, reason: duplicate ? 'duplicate' : 'no-source' };
}
