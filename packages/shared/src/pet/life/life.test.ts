import { describe, expect, it } from 'vitest';
import {
  createDefaultCharacterBible,
  mergeCharacterBible,
  sanitizeCharacterBible,
} from './bible';
import {
  createDefaultLifeBook,
  sanitizeLifeBook,
} from './book';
import { applyLifeBookAction } from './book-actions';
import { rankLifeActions, scoreLifeAction } from './decision';
import {
  LIFE_DECISION_LIMITS,
  appendLifeDecision,
  createDefaultDecisionLog,
  recentDecisionActionIds,
  sanitizeDecisionLog,
} from './decision-log';

const NOW = '2026-12-21T08:00:00.000Z';

describe('v7.12 角色圣经', () => {
  it('内置形象生成第一人称默认设定；导入形象结合种子字段', () => {
    const ranka = createDefaultCharacterBible('vrm:builtin:rankaluli', {}, NOW);
    expect(ranka.identity.displayName).toBe('冉卡露丽');
    expect(ranka.abilities.length).toBeGreaterThan(0);
    expect(ranka.want).toContain('小日子');
    const imported = createDefaultCharacterBible('vrm:custom-1', {
      displayName: '小满', selfReference: '本喵', traits: ['好奇', '贪吃'], likes: ['鱼干'],
    }, NOW);
    expect(imported.identity.displayName).toBe('小满');
    expect(imported.identity.selfReference).toBe('本喵');
    expect(imported.traits.map((item) => item.name)).toEqual(['好奇', '贪吃']);
    expect(imported.likes).toEqual(['鱼干']);
  });

  it('局部更新只改提供字段、标记 user；损坏/旧版本数据回落默认', () => {
    const base = createDefaultCharacterBible('vrm:builtin:xuetuan', {}, NOW);
    const updated = mergeCharacterBible(base, {
      want: '学会做更多点心', quirks: ['开心时哼歌'], traits: [{ name: '细心', intensity: 9 }],
    }, '2026-12-21T09:00:00.000Z');
    expect(updated.want).toBe('学会做更多点心');
    expect(updated.source).toBe('user');
    expect(updated.traits).toEqual([{ name: '细心', intensity: 5 }]);
    expect(updated.identity.displayName).toBe('雪团');
    expect(sanitizeCharacterBible({ version: 99 }, base)).toBe(base);
    expect(sanitizeCharacterBible('bad', base)).toBe(base);
  });
});

describe('v7.12 人生之书', () => {
  it('默认有第一章；章节/伏笔/事件状态机可连续推进与追溯', () => {
    let book = createDefaultLifeBook('vrm:builtin:rankaluli', NOW);
    expect(book.chapters[0]).toMatchObject({ index: 1, status: 'active' });

    const opened = applyLifeBookAction(book, { type: 'open-chapter', title: '第二章 · 夜话', theme: '陪伴' }, NOW);
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    expect(opened.book.chapters.map((c) => c.status)).toEqual(['closed', 'active']);
    book = opened.book;

    const added = applyLifeBookAction(book, { type: 'add-thread', title: '学做甜点', promise: '下次做给她吃', priority: 4 }, NOW);
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    const threadId = added.book.threads[0]!.id;
    const advanced = applyLifeBookAction(added.book, { type: 'advance-thread', threadId }, NOW);
    expect(advanced.ok && advanced.book.threads[0]!.status).toBe('developing');
    if (!advanced.ok) return;

    const event = applyLifeBookAction(advanced.book, {
      type: 'append-event', summary: '第一次尝试做曲奇', threadId, kind: 'scene',
    }, NOW);
    expect(event.ok).toBe(true);
    if (!event.ok) return;
    expect(event.book.threads[0]!.relatedEventIds).toHaveLength(1);
    expect(event.book.chapters.at(-1)!.keyEvents).toContain('第一次尝试做曲奇');

    const paid = applyLifeBookAction(event.book, { type: 'resolve-thread', threadId }, NOW);
    expect(paid.ok && paid.book.threads[0]!.status).toBe('payoff');
    expect(applyLifeBookAction(paid.ok ? paid.book : book, { type: 'advance-thread', threadId }, NOW)).toEqual({
      ok: false, reason: 'thread-not-setup',
    });
  });

  it('非法动作拒绝且不改原书；损坏数据回落默认', () => {
    const book = createDefaultLifeBook('k', NOW);
    expect(applyLifeBookAction(book, { type: 'open-chapter', title: '   ' }, NOW)).toEqual({ ok: false, reason: 'title-required' });
    expect(applyLifeBookAction(book, { type: 'close-chapter', chapterId: 'missing' }, NOW)).toEqual({ ok: false, reason: 'chapter-not-found' });
    expect(applyLifeBookAction(book, { type: 'append-event', summary: '' }, NOW)).toEqual({ ok: false, reason: 'summary-required' });
    expect(sanitizeLifeBook({ version: 2 }, 'k', NOW).chapters[0]!.title).toBe('第一章 · 相遇');
  });
});

describe('v7.12 Life Director 本地评分', () => {
  it('同一输入确定性排序；性格/需求/伏笔/重复因子生效且理由可解释', () => {
    const bible = createDefaultCharacterBible('vrm:builtin:xuetuan', {}, NOW);
    const candidates = [
      { id: 'chat-invite' as const, baseWeight: 12 },
      { id: 'roam-walk' as const, baseWeight: 18 },
      { id: 'memory-share' as const, baseWeight: 20 },
    ];
    const signals = {
      relationshipLevel: 2, mood: 'low', openThreadCount: 1,
      needs: { social: 0.9, curiosity: 0, comfort: 0, energy: 0.12 },
      recentActionIds: ['roam-walk'],
    };
    const ranked = rankLifeActions(candidates, bible, signals);
    expect(ranked).toEqual(rankLifeActions(candidates, bible, signals));
    expect(ranked[0]!.id).toBe('memory-share');
    const roam = ranked.find((item) => item.id === 'roam-walk')!;
    expect(roam.reasons.map((r) => r.code)).toEqual(expect.arrayContaining(['novelty:recent', 'energy:low']));
    const single = scoreLifeAction({ id: 'memory-share', baseWeight: 20 }, bible, signals);
    expect(single.reasons.map((r) => r.code)).toEqual(expect.arrayContaining(['bible:affinity', 'relationship:close', 'mood:comfort', 'thread:open', 'need:social']));
  });

  it('无角色圣经也可评分，仅使用基础权重与情境信号', () => {
    const ranked = rankLifeActions([
      { id: 'chat-invite', baseWeight: 12 },
      { id: 'scene-play', baseWeight: 35 },
    ], null, { workState: 'busy', mood: 'good' });
    expect(ranked[0]!.id).toBe('chat-invite');
    expect(ranked.find((item) => item.id === 'scene-play')!.reasons.map((r) => r.code)).toContain('work:busy');
  });
});

describe('v7.12 决策日志', () => {
  it('追加记录保留评分理由与最近条目；超出上限裁剪旧记录', () => {
    let log = createDefaultDecisionLog('k', NOW);
    const bigReasons = ['base:weight', 'bible:affinity', 'need:social', 'x1', 'x2', 'x3', 'x4', 'x5', 'x6', 'x7'];
    log = appendLifeDecision(log, {
      actionId: 'memory-share', outcome: 'accepted', score: 0.4321, reasons: bigReasons, at: NOW,
    }, NOW);
    log = appendLifeDecision(log, { actionId: 'memory-share', outcome: 'completed', score: 0.4321 }, NOW);
    log = appendLifeDecision(log, { actionId: 'memory-share', outcome: 'declined' }, NOW);
    expect(log.entries).toHaveLength(3);
    expect(log.entries[0]).toMatchObject({ actionId: 'memory-share', outcome: 'accepted', score: 0.432 });
    expect(log.entries[0]!.reasons).toHaveLength(LIFE_DECISION_LIMITS.reasons);
    expect(new Set(log.entries.map((item) => item.id)).size).toBe(3);
    expect(recentDecisionActionIds(log)).toEqual(['memory-share']);

    for (let index = 0; index < LIFE_DECISION_LIMITS.entries + 5; index += 1) {
      log = appendLifeDecision(log, { actionId: 'chat-invite', outcome: 'declined' }, NOW);
    }
    expect(log.entries).toHaveLength(LIFE_DECISION_LIMITS.entries);
    expect(recentDecisionActionIds(log)).toEqual([]);
  });

  it('损坏/旧版本数据回落空日志，非法动作与结果被丢弃', () => {
    expect(sanitizeDecisionLog(null, 'k', NOW)).toEqual(createDefaultDecisionLog('k', NOW));
    expect(sanitizeDecisionLog({ version: 2, selfKey: 'k', entries: [] }, 'k', NOW).entries).toEqual([]);
    const sanitized = sanitizeDecisionLog({
      version: 1,
      entries: [
        { actionId: 'unknown', outcome: 'accepted' },
        { actionId: 'chat-invite', outcome: 'weird' },
        { at: NOW, actionId: 'roam-walk', outcome: 'completed', score: 0.5, reasons: ['base:weight'], note: '  ' },
      ],
    }, 'k', NOW);
    expect(sanitized.entries).toHaveLength(1);
    expect(sanitized.entries[0]).toMatchObject({
      actionId: 'roam-walk', outcome: 'completed', score: 0.5, reasons: ['base:weight'], note: null,
    });
  });
});
