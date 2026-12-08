import { createStoryEventRepo, type DatabaseInstance } from '@wbfm/database';
import { ApiError } from '@wbfm/shared/errors';
import type { MemoryService } from '../memory/memory-service';
import type { AuditService } from '../governance/audit';

export function createStoryGovernanceService(
  db: DatabaseInstance,
  memories: MemoryService,
  audit?: AuditService,
) {
  const events = createStoryEventRepo(db);

  async function forget(
    eventId: string,
    input: { expectedVersion?: number; memoryAction?: 'archive' | 'delete' },
    now = new Date().toISOString(),
  ) {
    const event = events.getById(eventId);
    if (!event) throw ApiError.notFound('故事事件', eventId);
    if (event.status === 'forgotten') return { event, memory: null, idempotent: true };
    if (input.expectedVersion !== undefined && input.expectedVersion !== event.version) {
      throw ApiError.conflict('故事事件已被其他操作更新，请刷新后重试');
    }

    let memory: { id: string; status: string } | null = null;
    if (event.sourceType === 'meeting') {
      if (!event.memoryId) throw ApiError.conflict('会议事件缺少记忆引用，无法执行遗忘');
      const current = memories.get(event.memoryId);
      if (current) {
        if (!input.memoryAction) {
          throw new ApiError('CONFLICT', '会议事件必须同时归档或删除对应记忆', {
            memoryId: event.memoryId,
          });
        }
        if (input.memoryAction === 'archive') {
          const archived = await memories.update(event.memoryId, { status: 'archived' });
          if (!archived) throw ApiError.notFound('记忆', event.memoryId);
          memory = { id: archived.id, status: archived.status };
        } else {
          if (!memories.remove(event.memoryId)) throw ApiError.notFound('记忆', event.memoryId);
          memory = { id: event.memoryId, status: 'deleted' };
        }
      }
    }

    const changed = events.forget(eventId, now);
    if (changed) {
      audit?.append({
        kind: 'story_event_forgotten', actor: 'user',
        outcome: `${eventId}:${event.sourceType}:${memory?.status ?? 'story-only'}`,
      });
    }
    return { event: events.getById(eventId), memory, idempotent: !changed };
  }

  return { forget };
}
