import { beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, createSelfRepository } from '@wbfm/database';
import type { DatabaseInstance } from '@wbfm/database';
import type { ParsedCharacterCard } from '@wbfm/shared/character-card';
import { createWebCipher } from '../../secrets/cipher';
import type { ServiceDeps } from '../../services/base/deps';
import { createSettingsService } from '../../services/settings/settings-service';
import type { ResolvedChatTarget } from '../../chat/context/model-resolver';
import {
  AWAKENING_TEMPLATE,
  awakenSelf,
  normalizeOriginStory,
} from '../self-awakening';
import { getSelfProfile } from '../self-profile';

const KEY = 'vrm:builtin:xuetuan';
const CARD = { name: '雪团', description: '白鲸娘', traits: ['慵懒'], boundaries: ['不半夜吵人'] };

function makeTarget(output: string | Error): ResolvedChatTarget {
  return {
    provider: {
      chatStream: () => {
        async function* generate() {
          if (output instanceof Error) throw output;
          yield { delta: output };
        }
        return generate();
      },
    },
    model: { modelId: 'mock-model', capabilities: [] },
  } as unknown as ResolvedChatTarget;
}

/** 仅用于类型对齐：角色卡入参在服务里只需要 name/description/traits/boundaries */
type TestCard = ParsedCharacterCard;

describe('v5.8 首次自述', () => {
  let db: DatabaseInstance;
  let deps: ServiceDeps;

  beforeEach(() => {
    db = createDatabase(':memory:');
    deps = { db, cipher: createWebCipher() };
  });

  it('模型生成成功：写入来历与叙事，只播报一次', async () => {
    const result = await awakenSelf(deps, {
      selfKey: KEY,
      card: CARD as unknown as TestCard,
      target: makeTarget('我记得自己是从一张设定卡里醒过来的。后来我有了自己的第一个晚上。'),
    });
    expect(result?.created).toBe(true);
    expect(result?.say).toContain('设定卡里醒过来');

    const profile = getSelfProfile(deps, KEY)!;
    expect(profile.displayName).toBe('雪团');
    expect(profile.originStoryAt).toBeTruthy();
    expect(profile.narrative).toContain('设定卡');
    expect(profile.narrativeVersion).toBe(1);

    const again = await awakenSelf(deps, {
      selfKey: KEY,
      card: CARD as unknown as TestCard,
      target: makeTarget('不应再次使用'),
    });
    expect(again?.say).toBeNull();
    expect(again?.created).toBe(false);
  });

  it('模型失败：模板兜底，不阻断启用', async () => {
    const result = await awakenSelf(deps, {
      selfKey: KEY,
      card: CARD as unknown as TestCard,
      target: makeTarget(new Error('upstream 500')),
    });
    expect(result?.say).toBe(AWAKENING_TEMPLATE('雪团'));
    expect(getSelfProfile(deps, KEY)?.originStoryAt).toBeTruthy();
  });

  it('无模型目标时直接用模板，并记录审计', async () => {
    const result = await awakenSelf(deps, { selfKey: KEY, card: CARD as unknown as TestCard });
    expect(result?.say).toContain('我是雪团');
    const actions = createSelfRepository(db).events.list(KEY, 20).map((item) => item.action);
    expect(actions).toContain('profile.create');
    expect(actions).toContain('profile.update');
  });

  it('全局自我开关关闭时不建档、不自述', async () => {
    createSettingsService(deps).update({ selfMemoryEnabled: false });
    const result = await awakenSelf(deps, { selfKey: KEY, card: CARD as unknown as TestCard });
    expect(result).toBeNull();
    expect(getSelfProfile(deps, KEY)).toBeNull();
  });

  it('输出清理：去围栏、去引号、压缩空行、截断', () => {
    expect(normalizeOriginStory('```text\n「我是雪团。」\n```')).toBe('我是雪团。');
    expect(normalizeOriginStory('A\n\n\n\nB')).toBe('A\n\nB');
    expect(normalizeOriginStory('x'.repeat(400)).length).toBe(300);
    expect(normalizeOriginStory('   ')).toBe('');
  });
});
