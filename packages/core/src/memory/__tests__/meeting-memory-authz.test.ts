import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDatabase,
  createMeetingMemorySourceRepo,
  createMemoryEdgeRepository,
  createMemoryRepository,
  ensureMemoryVectorTable,
  searchMemoryVectors,
  upsertMemoryVector,
  type DatabaseInstance,
} from '@wbfm/database';
import { createWebCipher, type SecretCipher } from '../../secrets/cipher';
import { createMemoryService } from '../memory-service';
import { resolveEmbeddingTarget } from '../../ingestion/embedding-target';

vi.mock('../../ingestion/embedding-target', () => ({ resolveEmbeddingTarget: vi.fn() }));

const NOW = '2026-12-08T00:00:00.000Z';

describe('会议记忆授权与同界去重', () => {
  let db: DatabaseInstance;
  let cipher: SecretCipher;
  let memory: ReturnType<typeof createMemoryService>;
  let sources: ReturnType<typeof createMeetingMemorySourceRepo>;

  beforeEach(() => {
    db = createDatabase(':memory:');
    cipher = createWebCipher();
    vi.mocked(resolveEmbeddingTarget).mockReturnValue(null);
    memory = createMemoryService({ db, cipher });
    sources = createMeetingMemorySourceRepo(db);
  });

  function recallAs(assistantId: string, query: string, meetingMemberIds?: string[]) {
    return memory.recall({
      query,
      assistantId,
      budget: { maxItems: 10, maxTokens: 2000 },
      ...(meetingMemberIds ? { meetingMemberIds } : {}),
    });
  }

  async function rememberMeeting(content: string, recipientIds: string[], extra: {
    pinned?: boolean;
    subjectKey?: string;
  } = {}) {
    return memory.rememberOne({
      kind: 'event', content, importance: 0.8, scope: 'meeting', recipientIds,
      source: 'meeting', pinned: extra.pinned, subjectKey: extra.subjectKey,
    });
  }

  it('单聊与会议按成员授权；私有记忆不跨助手，置顶也不能绕过', async () => {
    await memory.rememberOne({
      kind: 'fact', content: 'A私有火锅偏好', importance: 0.8,
      scope: 'assistant', assistantId: 'a',
    });
    await memory.rememberOne({
      kind: 'fact', content: '全局项目名称', importance: 0.8, scope: 'global',
    });
    await rememberMeeting('AB共同发布决定', ['a', 'b']);
    await rememberMeeting('ABC共同周会决定', ['a', 'b', 'c']);
    await rememberMeeting('AB置顶约定', ['a', 'b'], { pinned: true });

    const aPrivate = await recallAs('a', '火锅');
    const bPrivate = await recallAs('b', '火锅');
    const cPrivate = await recallAs('c', '火锅');
    expect(aPrivate.map((m) => m.content)).toContain('A私有火锅偏好');
    expect(bPrivate.map((m) => m.content)).not.toContain('A私有火锅偏好');
    expect(cPrivate.map((m) => m.content)).not.toContain('A私有火锅偏好');

    const b = await recallAs('b', '发布');
    const cDecision = await recallAs('c', '发布');
    const cWeekly = await recallAs('c', '周会');
    expect(b.map((m) => m.content)).toContain('AB共同发布决定');
    expect(cDecision.map((m) => m.content)).not.toContain('AB共同发布决定');
    expect(cWeekly.map((m) => m.content)).toContain('ABC共同周会决定');

    const abMeeting = await recallAs('a', '发布', ['a', 'b']);
    expect(abMeeting.map((m) => m.content)).toContain('AB共同发布决定');
    const abcMeeting = await recallAs('a', '周会', ['a', 'b', 'c']);
    expect(abcMeeting.map((m) => m.content)).not.toContain('AB共同发布决定');
    expect(abcMeeting.map((m) => m.content)).toContain('ABC共同周会决定');

    const cPinned = await recallAs('c', '完全无关的天气');
    expect(cPinned.map((m) => m.content)).not.toContain('AB置顶约定');
    const bPinned = await recallAs('b', '完全无关的天气');
    expect(bPinned.map((m) => m.content)).toContain('AB置顶约定');
  });

  it('关系邻居不能把未授权会议记忆带回提示词，撤回后立即失效', async () => {
    const seed = await memory.rememberOne({
      kind: 'event', content: '独特种子议题', importance: 1,
      scope: 'assistant', assistantId: 'a',
    });
    const shared = await rememberMeeting('邻居共同记忆', ['a', 'b']);
    createMemoryEdgeRepository(db).link([{
      fromId: seed.id, toId: shared.id, relation: 'same_source', weight: 1,
    }]);

    const a = await memory.recall({ query: '独特种子议题', assistantId: 'a' });
    expect(a.map((m) => m.id)).toContain(shared.id);
    const c = await memory.recall({ query: '独特种子议题', assistantId: 'c' });
    expect(c.map((m) => m.id)).not.toContain(shared.id);

    sources.removeGrant(shared.id, 'b');
    const bAfter = await memory.recall({ query: '邻居共同记忆', assistantId: 'b' });
    expect(bAfter.map((m) => m.id)).not.toContain(shared.id);
    const aAfter = await memory.recall({ query: '邻居共同记忆', assistantId: 'a' });
    expect(aAfter.map((m) => m.id)).toContain(shared.id);

    expect(memory.remove(shared.id)).toBe(true);
    expect(sources.listGrants(shared.id)).toEqual([]);
    expect(sources.listByMemory(shared.id)).toEqual([]);
  });

  it('同主体只在相同作用域与相同接收者集合内合并', async () => {
    const first = await rememberMeeting('发布日期是周五', ['a', 'b'], { subjectKey: 'release:date' });
    const same = createMemoryRepository(db).findActiveBySubject('release:date', {
      scope: 'meeting', recipientIds: ['a', 'b'],
    });
    expect(same.map((m) => m.id)).toContain(first.id);
    expect(createMemoryRepository(db).findActiveBySubject('release:date', {
      scope: 'meeting', recipientIds: ['a', 'b', 'c'],
    })).toEqual([]);
    expect(createMemoryRepository(db).findActiveBySubject('release:date', {
      scope: 'assistant', assistantId: 'a',
    })).toEqual([]);

    const changed = await rememberMeeting('发布日期改到下周一', ['a', 'b'], {
      subjectKey: 'release:date',
    });
    expect(changed.id).not.toBe(first.id);
    expect(sources.listGrants(changed.id).map((g) => g.assistantId)).toEqual(['a', 'b']);
    expect(memory.get(first.id)?.status).toBe('superseded');
  });

  it('向量最近邻也应用授权：未授权的更近私有记忆不能挤掉合法结果', () => {
    const repo = createMemoryRepository(db);
    ensureMemoryVectorTable(db, 3);
    const privateA = repo.add({
      kind: 'fact', content: 'A私有向量', importance: 0.8,
      scope: 'assistant', assistantId: 'a',
    });
    const sharedAB = repo.add({
      kind: 'event', content: 'AB授权向量', importance: 0.8,
      scope: 'meeting', source: 'meeting',
    });
    sources.replaceGrants(sharedAB.id, ['a', 'b'], NOW);
    upsertMemoryVector(db, { id: Number(privateA.id), vector: [1, 0, 0] });
    upsertMemoryVector(db, { id: Number(sharedAB.id), vector: [0.99, 0.14, 0] });

    const visibleToB = searchMemoryVectors(db, {
      vector: [1, 0, 0], k: 1, scope: { assistantId: 'b' },
    });
    expect(visibleToB.map((m) => String(m.memoryId))).toEqual([sharedAB.id]);
    const visibleToC = searchMemoryVectors(db, {
      vector: [1, 0, 0], k: 1, scope: { assistantId: 'c' },
    });
    expect(visibleToC).toEqual([]);
  });
});
