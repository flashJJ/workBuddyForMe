import { beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, createSelfRepository } from '@wbfm/database';
import type { DatabaseInstance } from '@wbfm/database';
import { createWebCipher } from '../../secrets/cipher';
import type { ServiceDeps } from '../../services/base/deps';
import { ensureSelfProfile } from '../self-profile';
import { actOnSelfMemory, deleteSelfMemory, listSelfMemories } from '../self-memory';
import {
  exportSelfSnapshot,
  getSelfOverview,
  listSelfEvents,
  listSelfReflections,
  listSelfStrategies,
  selfSnapshotToMarkdown,
} from '../self-panel';
import { retireSelfStrategy } from '../self-strategy';

const KEY = 'vrm:builtin:xuetuan';
const OTHER = 'vrm:builtin:other';

describe('v5.8 面板服务：记忆处置、概览、导出与策略退役', () => {
  let db: DatabaseInstance;
  let deps: ServiceDeps;
  let repo: ReturnType<typeof createSelfRepository>;

  beforeEach(() => {
    db = createDatabase(':memory:');
    deps = { db, cipher: createWebCipher() };
    repo = createSelfRepository(db);
    ensureSelfProfile(deps, { selfKey: KEY });
  });

  function seedCandidate(content = '我答应过要少在他忙的时候插话。') {
    return repo.memories.add({
      selfKey: KEY,
      kind: 'promise',
      content,
      status: 'candidate',
      reviewRequired: true,
    });
  }

  it('候选确认后进入 active 并写 memory.confirm 审计', () => {
    const candidate = seedCandidate();
    const updated = actOnSelfMemory(deps, candidate.id, 'confirm', { selfKey: KEY })!;
    expect(updated.status).toBe('active');
    expect(updated.reviewRequired).toBe(false);
    const events = listSelfEvents(deps, { selfKey: KEY });
    expect(events[0]).toMatchObject({ action: 'memory.confirm', actor: 'user' });
  });

  it('提升会把重要度抬到至少 0.8，归档保留行', () => {
    const candidate = seedCandidate();
    const promoted = actOnSelfMemory(deps, candidate.id, 'promote', { selfKey: KEY })!;
    expect(promoted.status).toBe('active');
    expect(promoted.importance).toBeGreaterThanOrEqual(0.8);

    const archived = actOnSelfMemory(deps, candidate.id, 'archive', { selfKey: KEY })!;
    expect(archived.status).toBe('archived');
    expect(repo.memories.findById(candidate.id)).not.toBeNull();
    expect(listSelfEvents(deps, { selfKey: KEY })[0]?.action).toBe('memory.archive');
  });

  it('删除后不可再查；其他形象的同名 id 不可操作', () => {
    const candidate = seedCandidate();
    expect(actOnSelfMemory(deps, candidate.id, 'confirm', { selfKey: OTHER })).toBeNull();
    expect(deleteSelfMemory(deps, candidate.id, { selfKey: OTHER })).toBe(false);
    expect(deleteSelfMemory(deps, candidate.id, { selfKey: KEY })).toBe(true);
    expect(repo.memories.findById(candidate.id)).toBeNull();
    expect(listSelfEvents(deps, { selfKey: KEY })[0]?.action).toBe('memory.delete');
  });

  it('列表按状态过滤并返回过滤后的总量', () => {
    seedCandidate();
    repo.memories.add({
      selfKey: KEY,
      kind: 'experience',
      content: '我陪他把报错追到深夜。',
      status: 'active',
    });
    const all = listSelfMemories(deps, { selfKey: KEY });
    expect(all.total).toBe(2);
    expect(all.memories).toHaveLength(2);

    const candidates = listSelfMemories(deps, { selfKey: KEY, status: 'candidate' });
    expect(candidates.total).toBe(1);
    expect(candidates.memories[0]?.kind).toBe('promise');
  });

  it('概览：建档并给出四类统计与开关快照', () => {
    seedCandidate();
    const overview = getSelfOverview(deps, { selfKey: KEY });
    expect(overview.profile.selfKey).toBe(KEY);
    expect(overview.counts).toEqual({ memories: 0, candidates: 1, desires: 0, strategies: 0 });
    expect(overview.settings.selfMemoryEnabled).toBe(true);
    expect(overview.settings.selfInitiativeEnabled).toBe(false);
    expect(overview.settings.selfInitiativeDailyLimit).toBeGreaterThanOrEqual(1);
  });

  it('导出快照只含自我域数据，Markdown 为「她的一页」', () => {
    repo.profile.update(KEY, { displayName: '雪团', traits: ['慢热'], boundaries: ['不半夜吵人'] });
    repo.profile.setNarrative(KEY, '我是雪团。我记得那些一起熬夜的晚上。', 2);
    repo.memories.add({
      selfKey: KEY,
      kind: 'experience',
      content: '我陪他把报错追到深夜。',
      status: 'active',
    });
    repo.desires.add({ selfKey: KEY, kind: 'curiosity', content: '我想知道他有没有睡够。', intensity: 0.8 });
    repo.strategies.upsert({
      selfKey: KEY,
      domain: 'timing',
      key: 'timing:quiet-when-working',
      statement: '他在专注时，我先安静待着。',
    });

    const snapshot = exportSelfSnapshot(deps, { selfKey: KEY });
    expect(snapshot.format).toBe('wbfm-self-export');
    expect(snapshot.version).toBe(1);
    expect(snapshot.self.profile?.displayName).toBe('雪团');
    expect(snapshot.memories).toHaveLength(1);
    expect(snapshot.desires).toHaveLength(1);
    expect(snapshot.strategies).toHaveLength(1);
    expect(listSelfEvents(deps, { selfKey: KEY })[0]?.action).toBe('export');

    const markdown = selfSnapshotToMarkdown(snapshot);
    expect(markdown).toContain('# 她的一页');
    expect(markdown).toContain('雪团');
    expect(markdown).toContain('我陪他把报错追到深夜。');
    expect(markdown).toContain('他在专注时，我先安静待着。');
  });

  it('反思/策略/审计列表按形象隔离', () => {
    ensureSelfProfile(deps, { selfKey: OTHER });
    repo.reflections.add({
      selfKey: KEY,
      kind: 'daily',
      summary: '这两天我陪他改 bug。',
      narrativeAfter: '我是雪团。',
      narrativeVersion: 2,
      status: 'applied',
    });
    repo.strategies.upsert({
      selfKey: KEY,
      domain: 'timing',
      key: 'timing:quiet',
      statement: '他忙时我先安静。',
    });

    expect(listSelfReflections(deps, { selfKey: KEY })).toHaveLength(1);
    expect(listSelfReflections(deps, { selfKey: OTHER })).toHaveLength(0);
    expect(listSelfStrategies(deps, { selfKey: KEY, status: 'active' })).toHaveLength(1);
    expect(listSelfStrategies(deps, { selfKey: OTHER })).toHaveLength(0);
  });

  it('手动退役策略：只改状态并写 strategy.retire 审计', () => {
    const strategy = repo.strategies.upsert({
      selfKey: KEY,
      domain: 'tone',
      key: 'tone:short-when-busy',
      statement: '他忙的时候，我说短句。',
    });
    expect(retireSelfStrategy(deps, strategy.id, { selfKey: OTHER })).toBeNull();
    const retired = retireSelfStrategy(deps, strategy.id, { selfKey: KEY })!;
    expect(retired.status).toBe('retired');
    expect(retired.confidence).toBe(strategy.confidence);
    expect(listSelfEvents(deps, { selfKey: KEY })[0]).toMatchObject({
      action: 'strategy.retire',
      actor: 'user',
    });
  });
});
