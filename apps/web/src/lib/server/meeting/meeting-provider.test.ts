import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDatabase, createKnowledgeRepository, createMeetingKnowledgeGrantRepo, createMeetingRepository, type DatabaseInstance } from '@wbfm/database';
import type { MemoryService } from '@wbfm/core/memory';
import type { ServiceDeps, AssistantsService } from '@wbfm/core/services';
import { createMeetingDeps } from './meeting-provider';

const recall = vi.hoisted(() => vi.fn((_db: unknown, _options: unknown, _input: unknown) => ({
  output: '', refs: [], count: 0, truncated: false,
})));
vi.mock('@wbfm/core/story-line', () => ({ recallMeetingStory: recall }));

describe('会议故事回忆生产装配', () => {
  let db: DatabaseInstance;
  beforeEach(() => {
    db = createDatabase(':memory:');
    recall.mockClear();
  });
  afterEach(() => db.close());

  it('知识上下文使用同一个检索服务，授权后不会因原始 deps 缺 retrieveKnowledge 而消失', async () => {
    const meetings = createMeetingRepository(db);
    meetings.create({ id: 'm-kb', topic: '知识', memberIds: ['a'], mode: 'manual', modelId: null });
    createKnowledgeRepository(db).create({ id: 'kb1', name: '库', chunkSize: 500, chunkOverlap: 80 });
    createMeetingKnowledgeGrantRepo(db).upsertRestored({ meetingId: 'm-kb', enabled: true,
      knowledgeBaseId: 'kb1', grantVersion: 1 });
    const assistants = { list: () => [{ id: 'a', name: 'A', memoryEnabled: false }] } as unknown as AssistantsService;
    const deps = createMeetingDeps({ db } as ServiceDeps, assistants, {} as MemoryService);
    const context = deps.readMeetingKnowledge!({ meetingId: 'm-kb', speakerId: 'a', memberIds: ['a'],
      turnId: 'turn1', revision: 1, remainingCalls: () => 4, consumeCall: () => true,
      signal: new AbortController().signal });
    expect(context).not.toBeNull();
    expect(context?.isAllowed?.()).toBe(true);
    expect(context?.isCurrent()).toBe(true);
    // 空库检索仍会经过 retrieve → retrieveMany；若丢失 this，这里会抛 TypeError。
    await expect(context!.retrieve({ query: '任意查询' })).resolves.toMatchObject({ count: 0, refs: [] });
  });

  it('每次查询重读最新成员与记忆开关；关闭故事开关不影响 current', () => {
    const repo = createMeetingRepository(db);
    repo.create({
      id: 'm1', topic: '授权', memberIds: ['a', 'b'], mode: 'manual', modelId: null,
      storyRecallEnabled: true,
    });
    const enabled = { a: true, b: true };
    const assistants = {
      list: () => [
        { id: 'a', name: 'A', memoryEnabled: enabled.a },
        { id: 'b', name: 'B', memoryEnabled: enabled.b },
      ],
    } as unknown as AssistantsService;
    const deps = createMeetingDeps(
      { db } as ServiceDeps, assistants, {} as MemoryService,
    );
    const context = deps.readMeetingStory!({
      meetingId: 'm1', speakerId: 'a', memberIds: ['a', 'b'],
    });
    expect(context).not.toBeNull();

    context!.recall({ limit: 4 });
    expect(recall.mock.calls.at(-1)?.[1]).toMatchObject({
      assistantId: 'a', meetingMemberIds: ['a', 'b'],
    });

    db.prepare(`UPDATE meetings SET member_ids='["a"]' WHERE id='m1'`).run();
    context!.recall({ limit: 4 });
    expect(recall.mock.calls.at(-1)?.[1]).toMatchObject({ meetingMemberIds: ['a'] });

    db.prepare(`UPDATE meetings SET member_ids='["b"]' WHERE id='m1'`).run();
    expect(context!.isCurrent()).toBe(false);
    expect(() => context!.recall({ limit: 4 })).toThrow();

    db.prepare(`UPDATE meetings SET member_ids='["a","b"]' WHERE id='m1'`).run();
    enabled.a = false;
    expect(context!.isCurrent()).toBe(false);
    enabled.a = true;
    db.prepare(`UPDATE meeting_memory_settings SET story_recall_enabled=0 WHERE meeting_id='m1'`).run();
    expect(context!.isCurrent()).toBe(true);
    expect(context!.canRecall?.()).toBe(false);
    expect(() => context!.recall({ limit: 4 })).toThrow();

    repo.finalize('m1', 'finished');
    expect(context!.isCurrent()).toBe(false);
  });
});
