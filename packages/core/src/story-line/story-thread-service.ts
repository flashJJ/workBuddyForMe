import { randomUUID } from 'node:crypto';
import {
  createStoryEventRepo,
  createStoryThreadRepo,
  type DatabaseInstance,
} from '@wbfm/database';
import { ApiError } from '@wbfm/shared/errors';
import type {
  StoryThreadCreateInput,
  StoryThreadUpdateInput,
} from '@wbfm/shared/schemas';
import type { AuditService } from '../governance/audit';

export function createStoryThreadService(db: DatabaseInstance, audit?: AuditService) {
  const events = createStoryEventRepo(db);
  const threads = createStoryThreadRepo(db);

  function list(status?: 'open' | 'closed') {
    return { items: threads.list(status) };
  }

  function create(input: StoryThreadCreateInput, now = new Date().toISOString()) {
    const thread = threads.insert({
      id: randomUUID(), title: input.title, theme: input.theme, tags: input.tags,
      createdAt: now, updatedAt: now,
    }).thread;
    audit?.append({ kind: 'story_thread_created', actor: 'user', outcome: thread.id });
    return thread;
  }

  function update(id: string, input: StoryThreadUpdateInput, now = new Date().toISOString()) {
    const current = threads.get(id);
    if (!current) throw ApiError.notFound('故事线索', id);
    const { expectedVersion, ...patch } = input;
    const updated = threads.update(id, { ...patch, expectedVersion, updatedAt: now });
    if (updated === false) throw ApiError.conflict('线索已被其他操作更新，请刷新后重试');
    audit?.append({ kind: 'story_thread_updated', actor: 'user', outcome: id });
    return updated;
  }

  function setEventThread(
    eventId: string,
    input: { threadId: string | null; expectedVersion?: number },
    now = new Date().toISOString(),
  ) {
    const event = events.getById(eventId);
    if (!event || event.status === 'forgotten') throw ApiError.notFound('故事事件', eventId);
    if (input.expectedVersion !== undefined && input.expectedVersion !== event.version) {
      throw ApiError.conflict('故事事件已被其他操作更新，请刷新后重试');
    }
    if (input.threadId && !threads.get(input.threadId)) {
      throw ApiError.notFound('故事线索', input.threadId);
    }
    const changed = events.setThread(eventId, input.threadId, now);
    if (changed && input.threadId) {
      const occurredAt = event.occurredAt;
      const tx = db.transaction(() => {
        threads.touchFromEvent(input.threadId!, occurredAt, now);
      });
      tx();
    }
    if (changed) {
      audit?.append({ kind: 'story_event_linked', actor: 'user',
        outcome: `${eventId}:${input.threadId ?? 'none'}` });
    }
    return events.getById(eventId);
  }

  return { list, create, update, setEventThread };
}
