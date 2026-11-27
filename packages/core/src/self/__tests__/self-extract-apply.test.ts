import { beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, createSelfRepository } from '@wbfm/database';
import type { DatabaseInstance } from '@wbfm/database';
import { createWebCipher } from '../../secrets/cipher';
import type { ServiceDeps } from '../../services/base/deps';
import { ensureSelfProfile } from '../self-profile';
import type { SelfExtractedMemory } from '../extract/self-extract';
import { applySelfExtraction, archiveStaleSelfCandidates } from '../extract/self-extract-apply';

const KEY = 'vrm:builtin:xuetuan';
const NOW = new Date('2026-11-28T10:00:00.000Z');

function memory(overrides: Partial<SelfExtractedMemory>): SelfExtractedMemory {
  return {
    kind: 'experience',
    content: '我陪他把报错追到深夜。',
    importance: 0.7,
    confidence: 0.7,
    subjectKey: null,
    occurredAt: null,
    evidenceMessageId: null,
    ...overrides,
  };
}

describe('v5.8 自我抽取写入', () => {
  let db: DatabaseInstance;
  let deps: ServiceDeps;
  let repo: ReturnType<typeof createSelfRepository>;

  beforeEach(() => {
    db = createDatabase(':memory:');
    deps = { db, cipher: createWebCipher() };
    repo = createSelfRepository(db);
    ensureSelfProfile(deps, { selfKey: KEY });
  });

  function apply(extracted: Parameters<typeof applySelfExtraction>[1]['extracted'], now = NOW) {
    return applySelfExtraction(deps, {
      selfKey: KEY,
      extracted,
      conversationId: 'c1',
      sourceMessageId: 'm9',
      now,
    });
  }

  it('T0 直接生效，T1 落候选并标记待确认', () => {
    const result = apply({
      memories: [
        memory({ kind: 'experience', content: '我陪他把报错追到深夜。' }),
        memory({
          kind: 'promise',
          content: '我答应过少在他忙的时候插话。',
          subjectKey: 'promise:quiet',
        }),
      ],
      desires: [{ kind: 'care', content: '我想问他昨晚睡够没有。', intensity: 0.8 }],
    });
    expect(result.inserted).toBe(2);
    expect(result.desires).toBe(1);

    const list = repo.memories.list(KEY);
    const experience = list.find((item) => item.kind === 'experience')!;
    const promise = list.find((item) => item.kind === 'promise')!;
    expect(experience.status).toBe('active');
    expect(experience.reviewRequired).toBe(false);
    expect(promise.status).toBe('candidate');
    expect(promise.reviewRequired).toBe(true);
    expect(experience.occurredAt).toBe(NOW.toISOString());
    expect(experience.sourceMessageId).toBe('m9');
  });

  it('同主体相似内容更新而不新增，语义变化则取代旧条', () => {
    apply({
      memories: [
        memory({ content: '我陪他把报错追到深夜。', subjectKey: 'experience:debug-night' }),
      ],
      desires: [],
    });
    const updated = apply({
      memories: [
        memory({
          content: '我陪他把报错追到深夜',
          importance: 0.9,
          subjectKey: 'experience:debug-night',
        }),
      ],
      desires: [],
    });
    expect(updated.updated).toBe(1);
    expect(updated.inserted).toBe(0);
    expect(repo.memories.list(KEY)).toHaveLength(1);
    expect(repo.memories.list(KEY)[0]!.importance).toBe(0.9);

    const superseded = apply({
      memories: [
        memory({
          content: '我后来没再陪他熬夜，改成早点提醒他睡。',
          subjectKey: 'experience:debug-night',
        }),
      ],
      desires: [],
    });
    expect(superseded.superseded).toBe(1);
    const active = repo.memories.list(KEY, { status: 'active' });
    expect(active).toHaveLength(1);
    expect(active[0]!.content).toContain('早点提醒');
    expect(repo.memories.list(KEY, { status: 'superseded' })).toHaveLength(1);
  });

  it('无主体时近 7 天同文去重，红线内容直接跳过', () => {
    const first = apply({
      memories: [memory({ content: '我今天有点骄傲。', kind: 'feeling' })],
      desires: [],
    });
    expect(first.inserted).toBe(1);
    const second = apply({
      memories: [memory({ content: '我今天有点骄傲。', kind: 'feeling' })],
      desires: [],
    });
    expect(second.inserted).toBe(0);
    expect(second.skipped).toBe(1);

    const blocked = apply({
      memories: [
        memory({ content: '用户喜欢猫。', kind: 'preference' }),
        memory({ content: '他最近在吃抗抑郁的药。', kind: 'feeling' }),
      ],
      desires: [],
    });
    expect(blocked.inserted).toBe(0);
    expect(blocked.skipped).toBe(2);
  });

  it('候选超过 7 天自动归档', () => {
    const created = repo.memories.add({
      selfKey: KEY,
      kind: 'promise',
      content: '我答应过少插话。',
      status: 'candidate',
      reviewRequired: true,
    });
    db.prepare(`UPDATE avatar_self_memories SET created_at = ? WHERE id = ?`).run(
      '2026-11-01T00:00:00.000Z',
      Number(created.id),
    );
    expect(archiveStaleSelfCandidates(deps, KEY, NOW)).toBe(1);
    expect(repo.memories.findById(created.id)!.status).toBe('archived');
    const actions = repo.events.list(KEY, 20).map((item) => item.action);
    expect(actions).toContain('memory.archive');
  });

  it('心愿同文不重复，强度取更高值', () => {
    const first = apply({
      memories: [],
      desires: [{ kind: 'curiosity', content: '我想知道他后来睡够没有。', intensity: 0.4 }],
    });
    expect(first.desires).toBe(1);
    const second = apply({
      memories: [],
      desires: [{ kind: 'curiosity', content: '我想知道他后来睡够没有', intensity: 0.9 }],
    });
    expect(second.desires).toBe(0);
    const open = repo.desires.list(KEY, { status: 'open' });
    expect(open).toHaveLength(1);
    expect(open[0]!.intensity).toBe(0.9);
  });

  it('写入与取代都留审计', () => {
    apply({
      memories: [
        memory({ content: '我陪他把报错追到深夜。', subjectKey: 'experience:debug-night' }),
      ],
      desires: [{ kind: 'want', content: '我想学着找缓存问题。', intensity: 0.6 }],
    });
    apply({
      memories: [
        memory({ content: '我决定以后先让他自己试一次。', subjectKey: 'experience:debug-night' }),
      ],
      desires: [],
    });
    const actions = repo.events.list(KEY, 30).map((item) => item.action);
    expect(actions).toContain('memory.extract');
    expect(actions).toContain('memory.supersede');
    expect(actions).toContain('desire.create');
  });
});
