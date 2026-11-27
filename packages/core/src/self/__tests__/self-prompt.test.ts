import { beforeEach, describe, expect, it } from 'vitest';
import {
  createDatabase,
  createSelfRepository,
  createSettingsRepository,
} from '@wbfm/database';
import type { DatabaseInstance } from '@wbfm/database';
import type { AppSettings, Assistant } from '@wbfm/shared/types';
import { createWebCipher } from '../../secrets/cipher';
import type { ServiceDeps } from '../../services/base/deps';
import { patchVoiceSettings } from '../../voice/voice-settings';
import { buildSystemPrompt } from '../../chat/context/prompt';
import { ensureSelfProfile } from '../self-profile';
import { SELF_BLOCK_HEADER, buildSelfBlock, resolveSelfBlockBudget } from '../self-prompt';

const KEY = 'vrm:builtin:xuetuan';
const ON = { selfMemoryEnabled: true } as AppSettings;

describe('v5.8「她的自我」注入块', () => {
  let db: DatabaseInstance;
  let deps: ServiceDeps;

  beforeEach(() => {
    db = createDatabase(':memory:');
    deps = { db, cipher: createWebCipher() };
    patchVoiceSettings(createSettingsRepository(db), { avatarModelId: KEY });
    ensureSelfProfile(deps, { selfKey: KEY });
    const repo = createSelfRepository(db);
    repo.profile.setNarrative(KEY, '我记得那些一起把问题拆开的晚上。', 2);
    repo.memories.add({ selfKey: KEY, kind: 'experience', content: '我陪他把报错追到深夜。', importance: 0.9 });
    repo.memories.add({ selfKey: KEY, kind: 'feeling', content: '我今天有点骄傲。', importance: 0.6 });
    repo.desires.add({ selfKey: KEY, kind: 'care', content: '我想问他昨晚睡够没有。', intensity: 0.9 });
    repo.strategies.upsert({
      selfKey: KEY,
      domain: 'timing',
      key: 'timing:quiet',
      statement: '他专注时我先安静。',
    });
  });

  it('关闭时零注入；暂停时也不注入', () => {
    expect(buildSelfBlock(deps, { settings: { selfMemoryEnabled: false } as AppSettings })).toBeNull();
    createSelfRepository(db).profile.update(KEY, { status: 'paused' });
    expect(buildSelfBlock(deps, { settings: ON })).toBeNull();
  });

  it('段内顺序固定：你是谁 → 记得 → 想做 → 做法', () => {
    const block = buildSelfBlock(deps, { settings: ON, contextWindow: 6400 })!;
    expect(block.startsWith(SELF_BLOCK_HEADER)).toBe(true);
    const who = block.indexOf('- 你是谁：');
    const memory = block.indexOf('- 你最近记得：');
    const desire = block.indexOf('- 你现在想做：');
    const strategy = block.indexOf('- 你学会的做法：');
    expect(who).toBeGreaterThan(-1);
    expect(memory).toBeGreaterThan(who);
    expect(desire).toBeGreaterThan(memory);
    expect(strategy).toBeGreaterThan(desire);
    expect(block).toContain('我记得那些一起把问题拆开的晚上');
  });

  it('预算不足时优先裁策略，档案与记忆保留', () => {
    const repo = createSelfRepository(db);
    for (let i = 0; i < 3; i += 1) {
      repo.strategies.upsert({
        selfKey: KEY,
        domain: 'topic',
        key: `topic:${i}`,
        statement: `我学会的第 ${i} 个做法：${'先安静观察再决定要不要开口'.repeat(3)}`,
      });
    }
    expect(resolveSelfBlockBudget(2400)).toBe(120);
    const block = buildSelfBlock(deps, { settings: ON, contextWindow: 2400 })!;
    // 预算只够保留一条策略：后续策略被裁掉，心愿与记忆保持
    expect(block).not.toContain('我学会的第 0 个做法');
    expect(block).toContain('你现在想做');
    expect(block).toContain('- 你最近记得：');
    expect(block).toContain('- 你是谁：');
    expect(block).toContain('我记得那些一起把问题拆开的晚上');
  });

  it('提示词段落顺序：全局追加 → 她的自我 → 意图倾向', () => {
    const assistant = { systemPrompt: 'BASE', expressionEnabled: false } as Assistant;
    const prompt = buildSystemPrompt(assistant, null, null, null, null, null, {
      globalAppendPrompt: 'GLOBAL-APPEND',
      selfBlock: '【她的自我】SELF-BLOCK',
      intentHintBlock: 'INTENT-HINT',
    });
    const global = prompt.indexOf('GLOBAL-APPEND');
    const self = prompt.indexOf('SELF-BLOCK');
    const intent = prompt.indexOf('INTENT-HINT');
    expect(global).toBeGreaterThan(-1);
    expect(self).toBeGreaterThan(global);
    expect(intent).toBeGreaterThan(self);
  });
});
