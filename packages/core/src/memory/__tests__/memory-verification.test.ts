import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDatabase, type DatabaseInstance } from '@wbfm/database';
import { createWebCipher, type SecretCipher } from '../../secrets/cipher';
import { createMemoryService } from '../memory-service';
import { resolveEmbeddingTarget } from '../../ingestion/embedding-target';

vi.mock('../../ingestion/embedding-target', () => ({
  resolveEmbeddingTarget: vi.fn(),
}));

describe('v5.4 规则验证', () => {
  let db: DatabaseInstance;
  let cipher: SecretCipher;

  beforeEach(() => {
    db = createDatabase(':memory:');
    cipher = createWebCipher();
    vi.clearAllMocks();
    vi.mocked(resolveEmbeddingTarget).mockReturnValue(null);
  });

  function actions(memoryId: string): string[] {
    return (
      db
        .prepare(`SELECT action FROM memory_events WHERE memory_id = ? ORDER BY id ASC`)
        .all(Number(memoryId)) as Array<{ action: string }>
    ).map((row) => row.action);
  }

  it('手工创建的规则默认 confirmed，并记录验证时间', async () => {
    const memory = createMemoryService({ db, cipher });
    const rule = await memory.createManual({
      kind: 'rule',
      content: '部署前先跑数据库迁移',
      importance: 0.8,
    });
    expect(rule.verificationStatus).toBe('confirmed');
    expect(rule.verifiedAt).toBeTruthy();
    expect(memory.getStats().ruleTotal).toBe(1);
    expect(memory.getStats().ruleVerified).toBe(1);
  });

  it('抽取/摘要写入的规则默认 unverified，确认后写审计；反驳后仍保留', async () => {
    const memory = createMemoryService({ db, cipher });
    const rule = await memory.rememberOne({
      kind: 'rule',
      content: '连续三次失败后先改变节奏',
      importance: 0.7,
      source: 'extract',
      sourceMessageId: 'm1',
    });
    expect(rule.verificationStatus).toBe('unverified');

    const confirmed = memory.verify(rule.id, 'confirmed')!;
    expect(confirmed.verificationStatus).toBe('confirmed');
    expect(confirmed.verifiedAt).toBeTruthy();
    expect(actions(rule.id)).toEqual(['create', 'confirm']);

    const refuted = memory.verify(rule.id, 'refuted')!;
    expect(refuted.verificationStatus).toBe('refuted');
    expect(actions(rule.id)).toEqual(['create', 'confirm', 'refute']);
    expect(memory.list({ kind: 'rule', verificationStatus: 'refuted' })).toHaveLength(1);
  });

  it('v5.5：待确认规则只返回本会话未验证规则，确认后消失', async () => {
    const memory = createMemoryService({ db, cipher });
    const rule = await memory.rememberOne({
      kind: 'rule',
      content: '回复先给结论',
      importance: 0.7,
      source: 'extract',
      sourceConversationId: 'c1',
      sourceMessageId: 'm1',
    });
    await memory.rememberOne({
      kind: 'rule',
      content: '其他会话的规则',
      importance: 0.7,
      source: 'extract',
      sourceConversationId: 'c2',
      sourceMessageId: 'm2',
    });
    await memory.rememberOne({
      kind: 'fact',
      content: '用户在杭州',
      importance: 0.5,
      source: 'extract',
      sourceConversationId: 'c1',
      sourceMessageId: 'm3',
    });

    const pending = memory.pendingRules('c1');
    expect(pending.map((item) => item.id)).toEqual([rule.id]);
    expect(pending[0]?.content).toBe('回复先给结论');
    expect(pending[0]?.evidence.length).toBeGreaterThan(0);

    memory.verify(rule.id, 'confirmed');
    expect(memory.pendingRules('c1')).toHaveLength(0);
  });

  it('非规则记忆拒绝验证；不存在的 id 返回 null', async () => {
    const memory = createMemoryService({ db, cipher });
    const fact = await memory.createManual({
      kind: 'fact',
      content: '用户住在杭州',
      importance: 0.5,
    });
    expect(() => memory.verify(fact.id, 'confirmed')).toThrow(/只有规则记忆/);
    expect(memory.verify('999', 'confirmed')).toBeNull();
  });

  it('规则缺少证据时降级为 fact，有来源消息时自动补证据', async () => {
    const memory = createMemoryService({ db, cipher });
    const degraded = await memory.rememberOne({
      kind: 'rule',
      content: '无来源的推断步骤',
      importance: 0.6,
      source: 'extract',
    });
    expect(degraded.kind).toBe('fact');
    expect(degraded.verificationStatus).toBe('unverified');

    const withSource = await memory.rememberOne({
      kind: 'rule',
      content: '部署前先跑数据库迁移',
      importance: 0.8,
      source: 'extract',
      sourceMessageId: 'm1',
    });
    expect(withSource.kind).toBe('rule');
    expect(withSource.evidence).toEqual([{ type: 'message', refId: 'm1' }]);
    expect(withSource.verificationStatus).toBe('unverified');
  });

  it('未确认/已反驳规则不参与自动召回；确认后才注入并计入 trace', async () => {
    const memory = createMemoryService({ db, cipher });
    const rule = await memory.rememberOne({
      kind: 'rule',
      content: '部署前先跑数据库迁移',
      importance: 0.9,
      source: 'extract',
      sourceMessageId: 'm1',
    });
    expect(await memory.recall({ query: '部署前先跑' })).toEqual([]);

    memory.verify(rule.id, 'confirmed');
    const recalled = await memory.recall({ query: '部署前先跑' });
    expect(recalled.map((item) => item.id)).toEqual([rule.id]);
    expect(memory.getRecallTraces()[0]?.verifiedRules).toBe(1);

    memory.verify(rule.id, 'refuted');
    expect(await memory.recall({ query: '部署前先跑' })).toEqual([]);
  });
});
