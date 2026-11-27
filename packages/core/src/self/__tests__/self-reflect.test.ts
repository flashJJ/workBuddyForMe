import { beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, createSelfRepository } from '@wbfm/database';
import type { DatabaseInstance } from '@wbfm/database';
import type { AppSettings } from '@wbfm/shared/types';
import { createWebCipher } from '../../secrets/cipher';
import type { ServiceDeps } from '../../services/base/deps';
import { createSettingsService } from '../../services/settings/settings-service';
import { buildSelfBlock } from '../self-prompt';
import { ensureSelfProfile, getSelfProfile } from '../self-profile';
import {
  buildReflectionMessages,
  parseReflectionOutput,
  shouldReflect,
  applyReflection,
  applyPendingReflection,
  rejectPendingReflection,
  restoreNarrative,
  runSelfReflection,
  type ReflectionOutput,
} from '../reflect/self-reflect';

const KEY = 'vrm:builtin:xuetuan';
const NOW = new Date('2026-11-28T12:00:00.000Z');

describe('v5.8 离线反思与叙事', () => {
  let db: DatabaseInstance;
  let deps: ServiceDeps;
  let repo: ReturnType<typeof createSelfRepository>;

  beforeEach(() => {
    db = createDatabase(':memory:');
    deps = { db, cipher: createWebCipher() };
    repo = createSelfRepository(db);
    ensureSelfProfile(deps, { selfKey: KEY });
  });

  function seedMemories(count = 3): void {
    for (let i = 0; i < count; i += 1) {
      repo.memories.add({
        selfKey: KEY,
        kind: 'experience',
        content: `我陪他处理第 ${i} 个问题。`,
        importance: 0.7,
      });
    }
  }

  function output(overrides: Partial<ReflectionOutput> = {}): ReflectionOutput {
    return {
      summary: '这两天我一直在想，陪伴不只是说话。',
      narrative: '我是雪团。我记得那些一起把问题拆开的晚上，也记得要少插话。',
      requiresReview: false,
      desires: [{ kind: 'want', content: '我想学着先自己找一次原因。', intensity: 0.6 }],
      desireUpdates: [],
      strategyHints: [
        { domain: 'timing', key: 'timing:quiet-working', statement: '他忙的时候我先安静。' },
      ],
      ...overrides,
    };
  }

  it('触发门槛：新增至少 3 条、20 小时节流、开关关闭不触发', () => {
    seedMemories(2);
    expect(shouldReflect(deps, { now: NOW })).toMatchObject({
      ok: false,
      reason: 'not-enough',
      freshMemories: 2,
    });
    seedMemories(1);
    expect(shouldReflect(deps, { now: NOW })).toMatchObject({ ok: true, freshMemories: 3 });

    repo.profile.markReflected(KEY, new Date(NOW.getTime() - 60 * 60 * 1000).toISOString());
    expect(shouldReflect(deps, { now: NOW }).reason).toBe('throttled');
    expect(shouldReflect(deps, { force: true, now: NOW }).ok).toBe(true);

    createSettingsService(deps).update({ selfReflectEnabled: false });
    expect(shouldReflect(deps, { now: NOW }).reason).toBe('disabled');
  });

  it('反思提示词包含档案、记忆、心愿与做法统计', () => {
    seedMemories(1);
    repo.desires.add({ selfKey: KEY, kind: 'care', content: '想问他睡够没有。', intensity: 0.7 });
    repo.strategies.upsert({
      selfKey: KEY,
      domain: 'timing',
      key: 'timing:quiet',
      statement: '他专注时我先安静。',
    });
    const messages = buildReflectionMessages({
      profile: getSelfProfile(deps, KEY)!,
      memories: repo.memories.list(KEY),
      desires: repo.desires.list(KEY),
      strategies: repo.strategies.list(KEY),
    });
    const user = messages[1]!.content as string;
    expect(user).toContain('【名字】她');
    expect(user).toContain('我陪他处理第 0 个问题');
    expect(user).toContain('想问他睡够没有');
    expect(user).toContain('试次 0 成功 0 置信度 0.5');
    expect(messages[0]!.content as string).toContain('requiresReview');
  });

  it('解析：容忍围栏、默认字段，缺少第一人称则拒绝', () => {
    const parsed = parseReflectionOutput(
      '```json\n{"summary":"我最近学会安静。","narrative":"我一直陪着他。"}\n```',
    );
    expect(parsed.requiresReview).toBe(false);
    expect(parsed.desires).toEqual([]);
    expect(parsed.strategyHints).toEqual([]);
    expect(() => parseReflectionOutput('{"summary":"x","narrative":"他今天很累。"}')).toThrow(
      '第一人称',
    );
    expect(() => parseReflectionOutput('没有 JSON')).toThrow();
  });

  it('应用：叙事版本 +1、心愿与策略落库、写审计', () => {
    seedMemories(3);
    const applied = applyReflection(deps, {
      selfKey: KEY,
      output: output(),
      watermarkMemoryId: 3,
      memoryCount: 3,
      now: NOW,
    })!;
    expect(applied.applied).toBe(true);
    const profile = getSelfProfile(deps, KEY)!;
    expect(profile.narrativeVersion).toBe(2);
    expect(profile.narrative).toContain('一起把问题拆开');
    expect(profile.lastReflectedAt).toBe(NOW.toISOString());
    expect(repo.desires.list(KEY)).toHaveLength(1);
    expect(repo.strategies.list(KEY)).toHaveLength(1);
    const actions = repo.events.list(KEY, 30).map((item) => item.action);
    expect(actions).toContain('reflect.run');
    expect(actions).toContain('strategy.create');
  });

  it('涉及边界/信念：落 pending，不生效也不注入', () => {
    seedMemories(3);
    const pending = applyReflection(deps, {
      selfKey: KEY,
      output: output({ requiresReview: true }),
      watermarkMemoryId: 3,
      memoryCount: 3,
      now: NOW,
    })!;
    expect(pending.applied).toBe(false);
    expect(pending.reflection.status).toBe('pending');
    const profile = getSelfProfile(deps, KEY)!;
    expect(profile.narrative).toBe('');
    expect(profile.narrativeVersion).toBe(1);
    expect(repo.desires.list(KEY)).toHaveLength(0);

    const block = buildSelfBlock(deps, {
      selfKey: KEY,
      settings: { selfMemoryEnabled: true } as AppSettings,
      contextWindow: 6400,
    })!;
    expect(block).not.toContain('一起把问题拆开');
  });

  it('待定反思可确认或拒绝', () => {
    seedMemories(3);
    const pending = applyReflection(deps, {
      selfKey: KEY,
      output: output({ requiresReview: true }),
      watermarkMemoryId: 3,
      memoryCount: 3,
      now: NOW,
    })!.reflection;

    const rejected = rejectPendingReflection(deps, pending.id)!;
    expect(rejected.status).toBe('rejected');
    expect(getSelfProfile(deps, KEY)!.narrative).toBe('');

    const second = applyReflection(deps, {
      selfKey: KEY,
      output: output({ requiresReview: true, narrative: '我是雪团。我决定以后先问一句再动手。' }),
      watermarkMemoryId: 3,
      memoryCount: 3,
      now: NOW,
    })!.reflection;
    const applied = applyPendingReflection(deps, second.id)!;
    expect(applied.status).toBe('applied');
    expect(getSelfProfile(deps, KEY)!.narrative).toContain('先问一句');
  });

  it('回滚：新增 corrective 记录，版本继续前进', () => {
    seedMemories(3);
    const first = applyReflection(deps, {
      selfKey: KEY,
      output: output({ narrative: '我是雪团。我记得第一个版本。' }),
      watermarkMemoryId: 3,
      memoryCount: 3,
      now: NOW,
    })!.reflection;
    applyReflection(deps, {
      selfKey: KEY,
      output: output({ narrative: '我是雪团。这是第二版，和之前不太一样。' }),
      watermarkMemoryId: 3,
      memoryCount: 3,
      now: NOW,
    });
    expect(getSelfProfile(deps, KEY)!.narrativeVersion).toBe(3);

    const restored = restoreNarrative(deps, KEY, first.id)!;
    expect(restored.kind).toBe('corrective');
    expect(restored.narrativeVersion).toBe(4);
    expect(getSelfProfile(deps, KEY)!.narrative).toBe('我是雪团。我记得第一个版本。');
  });

  it('没有可用助手时不调用模型，静默返回 null', async () => {
    seedMemories(3);
    expect(await runSelfReflection(deps, { now: NOW })).toBeNull();
  });
});
