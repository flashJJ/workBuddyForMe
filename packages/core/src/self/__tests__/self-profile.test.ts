import { beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, createSelfRepository, createSettingsRepository } from '@wbfm/database';
import type { DatabaseInstance } from '@wbfm/database';
import { createWebCipher } from '../../secrets/cipher';
import type { ServiceDeps } from '../../services/base/deps';
import { patchVoiceSettings } from '../../voice/voice-settings';
import {
  ensureSelfProfile,
  getSelfProfile,
  resetSelfProfile,
  setSelfNarrative,
  updateSelfProfile,
} from '../self-profile';
import { resolveSelfKey } from '../self-key';

const KEY = 'vrm:builtin:xuetuan';

describe('v5.8 自我档案服务', () => {
  let db: DatabaseInstance;
  let deps: ServiceDeps;

  beforeEach(() => {
    db = createDatabase(':memory:');
    deps = { db, cipher: createWebCipher() };
  });

  function setAvatar(modelId: string): void {
    patchVoiceSettings(createSettingsRepository(db), { avatarModelId: modelId });
  }

  it('建档使用角色卡名字，重复 ensure 不覆盖用户编辑', () => {
    const first = ensureSelfProfile(deps, {
      selfKey: KEY,
      card: { name: '雪团' } as never,
    });
    expect(first.created).toBe(true);
    expect(first.profile.displayName).toBe('雪团');
    expect(first.profile.selfReference).toBe('我');
    expect(first.profile.status).toBe('active');

    updateSelfProfile(deps, KEY, { displayName: '雪团子', likes: ['白米饭', '  海边  '] });
    const again = ensureSelfProfile(deps, { selfKey: KEY });
    expect(again.created).toBe(false);
    expect(again.profile.displayName).toBe('雪团子');
    expect(again.profile.likes).toEqual(['白米饭', '海边']);
  });

  it('用户编辑钳制越界列表与空文本', () => {
    ensureSelfProfile(deps, { selfKey: KEY });
    const updated = updateSelfProfile(deps, KEY, {
      displayName: '  ',
      traits: Array.from({ length: 12 }, (_, i) => `特征${i}`),
      boundaries: ['  ', '不半夜吵人'],
    })!;
    // 空 displayName 视为未提供，保留原值
    expect(updated.displayName).toBe('她');
    expect(updated.traits).toHaveLength(8);
    expect(updated.boundaries).toEqual(['不半夜吵人']);
  });

  it('叙事写入做长度与版本钳制', () => {
    ensureSelfProfile(deps, { selfKey: KEY });
    const updated = setSelfNarrative(deps, KEY, '我'.repeat(400), 0)!;
    expect(updated.narrativeVersion).toBe(1);
    expect(updated.narrative.length).toBe(240);
  });

  it('重置：归档记忆、过期心愿、退役策略，叙事归零', () => {
    ensureSelfProfile(deps, { selfKey: KEY });
    const repo = createSelfRepository(db);
    repo.memories.add({ selfKey: KEY, kind: 'experience', content: '我陪他改到深夜。' });
    repo.memories.add({
      selfKey: KEY,
      kind: 'promise',
      content: '我答应过少插话。',
      status: 'candidate',
      reviewRequired: true,
    });
    repo.desires.add({ selfKey: KEY, kind: 'want', content: '想学会自己找缓存问题。' });
    repo.strategies.upsert({
      selfKey: KEY,
      domain: 'timing',
      key: 'timing:quiet',
      statement: '他忙的时候我先安静。',
    });
    setSelfNarrative(deps, KEY, '我记得那晚一起改 bug。', 2);

    resetSelfProfile(deps, KEY);
    const profile = getSelfProfile(deps, KEY)!;
    expect(profile.narrative).toBe('');
    expect(profile.narrativeVersion).toBe(1);
    expect(profile.origin).toBeNull();
    expect(repo.memories.list(KEY)).toHaveLength(2);
    expect(repo.memories.list(KEY).every((item) => item.status === 'archived')).toBe(true);
    expect(repo.desires.countOpen(KEY)).toBe(0);
    expect(repo.strategies.countActive(KEY)).toBe(0);

    const audit = repo.events.list(KEY, 20).map((item) => item.action);
    expect(audit).toContain('profile.reset');
  });

  it('自我归属跟随当前形象，换形象互不串台', () => {
    setAvatar('vrm:avatar-a');
    expect(resolveSelfKey(deps)).toBe('vrm:avatar-a');
    ensureSelfProfile(deps, { selfKey: resolveSelfKey(deps) });
    createSelfRepository(db).memories.add({
      selfKey: 'vrm:avatar-a',
      kind: 'feeling',
      content: '我今天很开心。',
    });

    setAvatar('vrm:avatar-b');
    expect(resolveSelfKey(deps)).toBe('vrm:avatar-b');
    const b = ensureSelfProfile(deps, { selfKey: resolveSelfKey(deps) });
    expect(b.created).toBe(true);
    expect(createSelfRepository(db).memories.list('vrm:avatar-b')).toHaveLength(0);
  });
});
