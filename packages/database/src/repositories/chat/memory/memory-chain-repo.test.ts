import { describe, expect, it } from 'vitest';
import { createDatabase, createMemoryRepository } from '../../../index';

describe('memory chain repository · v5.5', () => {
  it('按 subjectKey 返回完整版本链，旧版本在前', () => {
    const db = createDatabase(':memory:');
    const repo = createMemoryRepository(db);
    const first = repo.add({
      kind: 'preference',
      content: '用户住在北京',
      importance: 0.5,
      scope: 'assistant',
      assistantId: 'a1',
      subjectKey: 'residence:city',
    });
    const second = repo.add({
      kind: 'preference',
      content: '用户住在上海',
      importance: 0.5,
      scope: 'assistant',
      assistantId: 'a1',
      subjectKey: 'residence:city',
      version: 2,
    });
    repo.add({
      kind: 'preference',
      content: '其他助手住在广州',
      importance: 0.5,
      scope: 'assistant',
      assistantId: 'a2',
      subjectKey: 'residence:city',
    });
    repo.update(first.id, { status: 'superseded', supersededBy: second.id });

    const chain = repo.listChainBySubjectKey('residence:city', {
      scope: 'assistant',
      assistantId: 'a1',
    });
    expect(chain.map((memory) => memory.version)).toEqual([1, 2]);
    expect(chain.map((memory) => memory.status)).toEqual(['superseded', 'active']);
    expect(chain[0]?.supersededBy).toBe(second.id);
    expect(chain.every((memory) => memory.assistantId === 'a1')).toBe(true);
    expect(
      repo.listChainBySubjectKey('residence:unknown', { scope: 'assistant', assistantId: 'a1' }),
    ).toEqual([]);
    db.close();
  });
});
