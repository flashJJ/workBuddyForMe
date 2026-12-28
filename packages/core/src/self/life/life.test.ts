import { beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, createSettingsRepository } from '@wbfm/database';
import type { DatabaseInstance } from '@wbfm/database';
import { createWebCipher } from '../../secrets/cipher';
import type { ServiceDeps } from '../../services/base/deps';
import { patchVoiceSettings } from '../../voice/voice-settings';
import { resolveSelfKey } from '../self-key';
import { ensureSelfProfile, updateSelfProfile } from '../self-profile';
import { getCharacterBible, resetCharacterBible, updateCharacterBible } from './bible-service';
import { applyLifeBook, getLifeBook, resetLifeBook } from './book-service';
import { getDecisionLog, recordLifeDecision } from './decision-service';
import { recordLifeOutcome } from './director-service';
import { resetPetLifeData } from './reset';
import { createSettingsService } from '../../services/settings/settings-service';
import { listSelfMemories } from '../self-memory';

const KEY = 'vrm:builtin:xuetuan';
const NOW = new Date('2026-12-21T08:00:00.000Z');

describe('v7.12 自我人生服务', () => {
  let db: DatabaseInstance;
  let deps: ServiceDeps;

  beforeEach(() => {
    db = createDatabase(':memory:');
    deps = { db, cipher: createWebCipher() };
    patchVoiceSettings(createSettingsRepository(db), { avatarModelId: KEY });
  });

  it('角色圣经：缺省由自我档案推导，更新持久化，重置回落默认', () => {
    ensureSelfProfile(deps, { selfKey: KEY });
    updateSelfProfile(deps, KEY, { displayName: '雪团子', likes: ['热可可'] });
    const initial = getCharacterBible(deps);
    expect(initial.defaulted).toBe(true);
    expect(initial.bible.identity.displayName).toBe('雪团子');
    expect(initial.bible.likes).toEqual(['热可可']);

    const updated = updateCharacterBible(deps, {
      want: '学会做曲奇', traits: [{ name: '细心', intensity: 5 }], quirks: ['开心时哼歌'],
    });
    expect(updated.defaulted).toBe(false);
    expect(updated.bible.source).toBe('user');
    expect(updated.bible.want).toBe('学会做曲奇');
    expect(getCharacterBible(deps).bible.traits).toEqual([{ name: '细心', intensity: 5 }]);

    const reset = resetCharacterBible(deps);
    expect(reset.defaulted).toBe(true);
    expect(reset.bible.want).not.toBe('学会做曲奇');
  });

  it('人生之书：章节/伏笔/事件落账持久化，非法动作不改状态', () => {
    const initial = getLifeBook(deps, { now: NOW });
    expect(initial.chapters[0]!.status).toBe('active');

    const opened = applyLifeBook(deps, {
      type: 'open-chapter', title: '第二章 · 夜话', theme: '陪伴', goals: ['一起看完一场戏'],
    }, { now: NOW });
    expect(opened.ok).toBe(true);
    const added = applyLifeBook(deps, { type: 'add-thread', title: '学做甜点', promise: '下次做给她吃' }, { now: NOW });
    expect(added.ok && added.book.threads).toHaveLength(1);
    if (!added.ok) return;
    const threadId = added.book.threads[0]!.id;
    const event = applyLifeBook(deps, { type: 'append-event', summary: '第一次做曲奇', threadId }, { now: NOW });
    expect(event.ok).toBe(true);
    expect(getLifeBook(deps).events.some((item) => item.summary === '第一次做曲奇')).toBe(true);

    const invalid = applyLifeBook(deps, { type: 'resolve-thread', threadId: 'missing' }, { now: NOW });
    expect(invalid).toEqual({ ok: false, reason: 'thread-not-found' });
    const reset = resetLifeBook(deps, { now: NOW });
    expect(reset.chapters).toHaveLength(1);
    expect(getLifeBook(deps, { now: NOW }).threads).toEqual([]);
  });

  it('重置自我联动清理 pet-life.* 但保留其他 settings_kv', () => {
    updateCharacterBible(deps, { want: '自定义' });
    applyLifeBook(deps, { type: 'add-thread', title: '伏笔' }, { now: NOW });
    const settings = createSettingsRepository(db);
    settings.setJson('other-key', { keep: true });
    resetPetLifeData(deps, resolveSelfKey(deps));
    expect(getCharacterBible(deps).defaulted).toBe(true);
    expect(getLifeBook(deps).threads).toEqual([]);
    expect(settings.getJson('other-key', null)).toEqual({ keep: true });
  });

  it('决策日志按 selfKey 隔离持久化；拒绝只记日志与事件，不写记忆', () => {
    const result = recordLifeOutcome(deps, {
      actionId: 'chat-invite', outcome: 'declined', score: 0.2, reasons: ['base:weight'],
    }, { now: NOW });
    expect(result.memoryRecorded).toBe(false);
    expect(result.record).toMatchObject({ actionId: 'chat-invite', outcome: 'declined', score: 0.2 });
    expect(result.book.events.at(-1)).toMatchObject({
      kind: 'interaction:declined',
      summary: '她问能不能聊两句，你说改天吧，她就乖乖等着了。',
    });
    expect(getDecisionLog(deps, { selfKey: KEY }).entries).toHaveLength(1);

    recordLifeDecision(deps, { actionId: 'roam-walk', outcome: 'accepted' }, { selfKey: 'other-self', now: NOW });
    expect(getDecisionLog(deps, { selfKey: KEY }).entries).toHaveLength(1);
    expect(getDecisionLog(deps, { selfKey: 'other-self' }).entries).toHaveLength(1);
  });

  it('完成落账：推进匹配伏笔、写人生事件，并复用抽取服务写入经历记忆', () => {
    ensureSelfProfile(deps, { selfKey: KEY });
    const added = applyLifeBook(deps, { type: 'add-thread', title: '学做甜点', promise: '下次做给她吃' }, { now: NOW });
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    const threadId = added.book.threads[0]!.id;

    const completed = recordLifeOutcome(deps, {
      actionId: 'builtin-eat', outcome: 'completed', score: 0.71, reasons: ['bible:affinity', 'thread:open'],
    }, { now: NOW });
    expect(completed.memoryRecorded).toBe(true);
    const thread = completed.book.threads.find((item) => item.id === threadId)!;
    expect(thread.status).toBe('developing');
    expect(thread.relatedEventIds).toHaveLength(1);
    const event = completed.book.events.at(-1)!;
    expect(event).toMatchObject({
      kind: 'interaction:completed',
      threadId,
      summary: '你们一起干饭，吃得香喷喷，她又悄悄记下了一笔。',
    });
    const memories = listSelfMemories(deps, { selfKey: KEY }).memories;
    expect(memories).toHaveLength(1);
    expect(memories[0]).toMatchObject({ kind: 'experience', source: 'extract', status: 'active' });
    expect(memories[0]!.content).toBe('今天和主人一起干饭，我吃得可香了。');

    createSettingsService(deps).update({ selfMemoryEnabled: false });
    const silent = recordLifeOutcome(deps, { actionId: 'builtin-eat', outcome: 'completed' }, { now: NOW });
    expect(silent.memoryRecorded).toBe(false);
    expect(listSelfMemories(deps, { selfKey: KEY }).memories).toHaveLength(1);
    expect(getDecisionLog(deps).entries).toHaveLength(2);
  });

  it('完成落账去重日键按本地日界，跨本地午夜不合并为同一天', () => {
    const previousTz = process.env.TZ;
    process.env.TZ = 'Asia/Shanghai';
    try {
      ensureSelfProfile(deps, { selfKey: KEY });
      const beforeMidnight = new Date(2026, 10, 28, 23, 30, 0);
      const afterMidnight = new Date(2026, 10, 29, 0, 30, 0);
      expect(
        recordLifeOutcome(deps, { actionId: 'builtin-eat', outcome: 'completed' }, { now: beforeMidnight }).memoryRecorded,
      ).toBe(true);
      expect(
        recordLifeOutcome(deps, { actionId: 'builtin-eat', outcome: 'completed' }, { now: afterMidnight }).memoryRecorded,
      ).toBe(true);
      expect(listSelfMemories(deps, { selfKey: KEY }).memories).toHaveLength(2);
    } finally {
      if (previousTz === undefined) delete process.env.TZ;
      else process.env.TZ = previousTz;
    }
  });

  it('每个动作完成后的口语化记忆都通过第一人称/长度门禁', () => {
    ensureSelfProfile(deps, { selfKey: KEY });
    const actionIds = [
      'scene-play', 'scene-improvise', 'roam-walk', 'theater-open',
      'memory-share', 'desire-share', 'chat-invite', 'builtin-eat', 'builtin-fat',
    ] as const;
    for (const actionId of actionIds) {
      const result = recordLifeOutcome(deps, { actionId, outcome: 'completed' }, { now: NOW });
      expect(result.memoryRecorded).toBe(true);
      expect(result.book.events.at(-1)!.summary).toMatch(/^你们.+，她又悄悄记下了一笔。$/);
    }
    const memories = listSelfMemories(deps, { selfKey: KEY }).memories;
    expect(memories).toHaveLength(actionIds.length);
    for (const memory of memories) {
      expect(memory.content.startsWith('今天')).toBe(true);
      expect(memory.content).toContain('我');
      expect(memory.content.length).toBeLessThanOrEqual(80);
    }
  });
});
