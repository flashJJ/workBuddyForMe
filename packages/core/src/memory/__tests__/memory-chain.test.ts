import { afterEach, describe, expect, it } from 'vitest';
import { createDatabase, createMemoryRepository, type DatabaseInstance } from '@wbfm/database';
import { createWebCipher } from '../../secrets/cipher';
import { createMemoryService } from '../memory-service';

describe('v5.5 memory-service.chain', () => {
  let db: DatabaseInstance | null = null;

  afterEach(() => {
    db?.close();
    db = null;
  });

  it('无 subjectKey 时返回单条', () => {
    db = createDatabase(':memory:');
    const service = createMemoryService({ db, cipher: createWebCipher() });
    const repo = createMemoryRepository(db);
    const memory = repo.add({ kind: 'fact', content: '一次性事实', importance: 0.5 });
    const chain = service.chain(memory.id);
    expect(chain).toHaveLength(1);
    expect(chain[0]).toMatchObject({ id: memory.id, version: 1, status: 'active' });
    expect(service.chain('9999')).toEqual([]);
  });

  it('多版本按版本升序，superseded 保留取代关系', () => {
    db = createDatabase(':memory:');
    const service = createMemoryService({ db, cipher: createWebCipher() });
    const repo = createMemoryRepository(db);
    const first = repo.add({
      kind: 'preference',
      content: '用户住在北京',
      importance: 0.5,
      subjectKey: 'residence:city',
      scope: 'assistant',
      assistantId: 'a1',
    });
    const second = repo.add({
      kind: 'preference',
      content: '用户住在上海',
      importance: 0.5,
      subjectKey: 'residence:city',
      scope: 'assistant',
      assistantId: 'a1',
      version: 2,
    });
    repo.add({
      kind: 'preference',
      content: '其他助手住在广州',
      importance: 0.5,
      subjectKey: 'residence:city',
      scope: 'assistant',
      assistantId: 'a2',
    });
    repo.update(first.id, { status: 'superseded', supersededBy: second.id });

    const chain = service.chain(second.id);
    expect(chain.map((entry) => entry.version)).toEqual([1, 2]);
    expect(chain[0]).toMatchObject({
      status: 'superseded',
      supersededBy: second.id,
    });
    expect(chain[1]).toMatchObject({ status: 'active', supersededBy: null });
  });
});
