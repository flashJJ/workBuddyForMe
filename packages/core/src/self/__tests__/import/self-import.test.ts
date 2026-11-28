import { beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, createSelfRepository } from '@wbfm/database';
import type { DatabaseInstance } from '@wbfm/database';
import { createWebCipher } from '../../../secrets/cipher';
import type { ServiceDeps } from '../../../services/base/deps';
import { ensureSelfProfile } from '../../self-profile';
import {
  applySelfImport,
  validateSelfImport,
  type SelfImportEnvelope,
} from '../../import';

const KEY = 'vrm:builtin:xuetuan';
const SOURCE = 'vrm:builtin:old';

function payload(overrides: Record<string, unknown> = {}) {
  return {
    format: 'wbfm-self-export',
    version: 1,
    self: {
      selfKey: SOURCE,
      displayName: '雪团',
      profile: {
        displayName: '雪团',
        selfReference: '我',
        origin: '我是从一张设定卡里醒过来的。',
        narrative: '我记得那些一起熬夜的晚上。',
        narrativeVersion: 3,
        originStoryAt: '2026-11-01T00:00:00.000Z',
        traits: ['慢热'],
        likes: ['白米饭'],
        dislikes: [],
        boundaries: ['不半夜吵人'],
      },
    },
    memories: [
      {
        kind: 'experience',
        content: '我陪他把报错追到深夜。',
        importance: 0.8,
        confidence: 0.9,
        status: 'active',
        source: 'extract',
        subjectKey: 'experience:debug-night',
      },
      {
        kind: 'promise',
        content: '我答应过少在他忙的时候插话。',
        importance: 0.6,
        confidence: 0.7,
        status: 'candidate',
        source: 'extract',
        subjectKey: 'promise:quiet',
      },
    ],
    desires: [{ kind: 'curiosity', content: '我想知道他有没有睡够。', intensity: 0.7 }],
    strategies: [
      {
        domain: 'timing',
        key: 'timing:quiet',
        statement: '他忙时我先安静。',
        confidence: 0.6,
      },
    ],
    dates: [
      {
        kind: 'birthday',
        title: '她的生日',
        month: 12,
        day: 1,
        year: 2024,
        leadDays: 1,
        enabled: true,
      },
    ],
    ...overrides,
  };
}

function validate(raw: unknown): SelfImportEnvelope {
  const result = validateSelfImport(raw, { maxBytes: 2 * 1024 * 1024 });
  if (!result.ok) throw new Error(`校验失败：${result.reason}`);
  return result.envelope;
}

describe('v5.9 自我导入', () => {
  let db: DatabaseInstance;
  let deps: ServiceDeps;

  beforeEach(() => {
    db = createDatabase(':memory:');
    deps = { db, cipher: createWebCipher() };
  });

  it('格式/版本/selfKey/大小校验', () => {
    const base = payload();
    expect(validateSelfImport({ ...base, format: 'other' }, { maxBytes: 1024 })).toEqual({
      ok: false,
      reason: 'format',
    });
    expect(validateSelfImport({ ...base, version: 2 }, { maxBytes: 1024 })).toEqual({
      ok: false,
      reason: 'version',
    });
    expect(
      validateSelfImport({ ...base, self: { selfKey: '  ' } }, { maxBytes: 1024 }),
    ).toEqual({ ok: false, reason: 'selfKey' });
    expect(validateSelfImport(base, { maxBytes: 10, bytes: 100 })).toEqual({
      ok: false,
      reason: 'too_large',
    });
  });

  it('空白档案：整份导入名字/来历/叙事与四类数据', () => {
    ensureSelfProfile(deps, { selfKey: KEY });
    const result = applySelfImport(deps, validate(payload()));
    expect(result).toMatchObject({
      sourceSelfKey: SOURCE,
      imported: { memories: 2, desires: 1, strategies: 1, dates: 1 },
      skipped: { memories: 0, desires: 0, strategies: 0, dates: 0 },
      profileUpdated: true,
    });

    const repo = createSelfRepository(db);
    const profile = repo.profile.find(KEY)!;
    expect(profile.displayName).toBe('雪团');
    expect(profile.narrative).toBe('我记得那些一起熬夜的晚上。');
    expect(profile.narrativeVersion).toBe(3);
    expect(profile.originStoryAt).toBe('2026-11-01T00:00:00.000Z');
    expect(profile.boundaries).toEqual(['不半夜吵人']);

    const memories = repo.memories.list(KEY, { limit: 10 });
    expect(memories).toHaveLength(2);
    const candidate = memories.find((memory) => memory.status === 'candidate')!;
    expect(candidate.reviewRequired).toBe(true);
    expect(repo.desires.list(KEY, { status: 'open' })).toHaveLength(1);
    expect(repo.strategies.list(KEY, { status: 'active' })).toHaveLength(1);
    const dates = repo.dates.list(KEY);
    expect(dates).toHaveLength(1);
    expect(dates[0]).toMatchObject({ title: '她的生日', month: 12, day: 1, year: 2024 });
  });

  it('非空档案：不覆盖名字与叙事，只补空缺与清单并集', () => {
    const repo = createSelfRepository(db);
    repo.profile.ensure({ selfKey: KEY, displayName: '本地她' });
    repo.profile.update(KEY, { likes: ['轻音乐'] });
    repo.profile.setNarrative(KEY, '本地叙事', 5);
    repo.memories.add({ selfKey: KEY, kind: 'feeling', content: '本地的一条感受。', status: 'active' });

    const result = applySelfImport(deps, validate(payload()));
    const profile = repo.profile.find(KEY)!;
    expect(result.profileUpdated).toBe(true);
    expect(profile.displayName).toBe('本地她');
    expect(profile.narrative).toBe('本地叙事');
    expect(profile.narrativeVersion).toBe(5);
    expect(profile.origin).toBe('我是从一张设定卡里醒过来的。');
    expect(profile.likes).toEqual(['轻音乐', '白米饭']);
  });

  it('去重：同主体键/同内容跳过，重复导入幂等', () => {
    ensureSelfProfile(deps, { selfKey: KEY });
    const first = applySelfImport(deps, validate(payload()));
    expect(first.imported.memories).toBe(2);

    const second = applySelfImport(deps, validate(payload()));
    expect(second.imported).toEqual({ memories: 0, desires: 0, strategies: 0, dates: 0 });
    expect(second.skipped).toEqual({ memories: 2, desires: 1, strategies: 1, dates: 1 });

    const all = createSelfRepository(db).memories.list(KEY, { limit: 20 });
    expect(all).toHaveLength(2);
  });

  it('纪念日脏数据丢弃：非法月日、超长标题、未来起始年', () => {
    ensureSelfProfile(deps, { selfKey: KEY });
    const result = applySelfImport(
      deps,
      validate(
        payload({
          dates: [
            { kind: 'custom', title: '不存在', month: 2, day: 30 },
            { kind: 'custom', title: 'x'.repeat(50), month: 1, day: 1 },
            { kind: 'birthday', title: '有效', month: 1, day: 1, year: null, leadDays: 3 },
          ],
        }),
      ),
    );
    expect(result.imported.dates).toBe(1);
    expect(createSelfRepository(db).dates.list(KEY)[0]?.leadDays).toBe(3);
  });

  it('脏数据逐条丢弃：未知 kind、超长、非 open 心愿、非 active 策略', () => {
    ensureSelfProfile(deps, { selfKey: KEY });
    const dirty = payload({
      memories: [
        { kind: 'unknown', content: '不该进来' },
        { kind: 'experience', content: 'x'.repeat(200) },
        { kind: 'feeling', content: '我有点高兴。', status: 'archived' },
      ],
      desires: [
        { kind: 'want', content: '已满足的心愿', status: 'satisfied' },
        { kind: 'want', content: '有效心愿', status: 'open' },
      ],
      strategies: [
        { domain: 'timing', key: 'timing:a', statement: '旧做法', status: 'retired' },
        { domain: 'timing', key: 'timing:b', statement: '新做法', status: 'active' },
      ],
    });
    const result = applySelfImport(deps, validate(dirty));
    expect(result.imported.memories).toBe(1);
    expect(result.imported.desires).toBe(1);
    expect(result.imported.strategies).toBe(1);
    const repo = createSelfRepository(db);
    expect(repo.memories.list(KEY)[0]!.content).toBe('我有点高兴。');
    expect(repo.strategies.findByKey(KEY, 'timing', 'timing:b')).not.toBeNull();
    expect(repo.strategies.findByKey(KEY, 'timing', 'timing:a')).toBeNull();
  });

  it('写入 import 审计', () => {
    ensureSelfProfile(deps, { selfKey: KEY });
    applySelfImport(deps, validate(payload()));
    const events = createSelfRepository(db).events.list(KEY, 5);
    expect(events[0]).toMatchObject({ action: 'import', actor: 'user' });
    expect(events[0]!.summary).toContain('记忆 2');
  });
});
