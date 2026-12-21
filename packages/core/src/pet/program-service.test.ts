import { createDatabase } from '@wbfm/database';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  PET_PROGRAMS_META_KEY,
  PetProgramLimitError,
  createPetProgramService,
} from './program-service';

const ITEMS = [
  { atMs: 0, directive: { kind: 'say' as const, text: '来了' } },
  { atMs: 1_500, directive: { kind: 'move' as const, to: { slot: 'center' } } },
];

describe('v6.3 M3b：她的小节目服务', () => {
  let db: ReturnType<typeof createDatabase>;

  beforeEach(() => {
    db = createDatabase(':memory:');
  });

  afterEach(() => {
    db.close();
  });

  it('保存后可枚举/读取，同名保存覆盖而不是新增', () => {
    let tick = 1;
    const service = createPetProgramService({
      db,
      now: () => tick++,
      createId: () => 'pp_fixed',
    });
    const saved = service.save({ name: '端茶', items: ITEMS, totalMs: 4_000 });
    expect(saved).toMatchObject({ id: 'pp_fixed', name: '端茶', createdAt: 1, updatedAt: 1 });
    expect(service.list()).toHaveLength(1);
    expect(service.get('pp_fixed')?.totalMs).toBe(4_000);

    const updated = service.save({ name: '端茶', items: ITEMS });
    expect(updated.id).toBe('pp_fixed');
    expect(updated.createdAt).toBe(1);
    expect(service.list()).toHaveLength(1);
  });

  it('超过 100 条时拒绝新增，但删除后可继续保存', () => {
    let index = 0;
    const service = createPetProgramService({
      db,
      createId: () => `pp_${index++}`,
      now: () => index,
    });
    for (let i = 0; i < 100; i += 1) {
      service.save({ name: `节目 ${i}`, items: ITEMS });
    }
    expect(() => service.save({ name: '第 101 个', items: ITEMS })).toThrow(PetProgramLimitError);

    expect(service.remove('pp_0')).toBe(true);
    expect(service.remove('pp_0')).toBe(false);
    expect(service.save({ name: '第 101 个', items: ITEMS }).name).toBe('第 101 个');
    expect(service.list()).toHaveLength(100);
  });

  it('坏 JSON / 坏条目直接跳过，不抛错', () => {
    db.prepare('INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(
      PET_PROGRAMS_META_KEY,
      '{"version":1,"programs":[{"id":"bad"},',
    );
    const service = createPetProgramService({ db });
    expect(service.list()).toEqual([]);

    db.prepare('UPDATE meta SET value = ? WHERE key = ?').run(
      JSON.stringify({
        version: 1,
        programs: [
          { id: 'ok', name: '好的', items: ITEMS, createdAt: 1, updatedAt: 1 },
          { id: 'bad', name: '', items: [] },
        ],
      }),
      PET_PROGRAMS_META_KEY,
    );
    expect(service.list().map((item) => item.id)).toEqual(['ok']);
  });
});
