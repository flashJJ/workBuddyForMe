import { describe, expect, it } from 'vitest';
import type { ResolvedChatTarget } from '@wbfm/core/chat';
import { createPetScriptGenerator } from '../service';
import type { PetScriptGenerationState, PetScriptGenerationStore } from '../state';

/**
 * v6.1 L5：showType 生成分支。
 * 与 service.test 分开，保持两个文件都在 300 行门禁内。
 */

const NOW = new Date(2026, 10, 13, 12, 0);

const target = {
  model: { modelId: 'mock-model' },
  provider: {},
} as unknown as ResolvedChatTarget;

function memoryStore(): PetScriptGenerationStore & { state: unknown } {
  const box = {
    state: null as unknown,
    load: () => box.state,
    save: (state: PetScriptGenerationState) => {
      box.state = state;
    },
  };
  return box;
}

function memoryStoryStore() {
  const box = {
    state: null as unknown,
    load: () => box.state,
    save: (state: unknown) => {
      box.state = state;
    },
  };
  return box;
}

function setup(raw: string) {
  const prompts: Array<{ system: string; user: string }> = [];
  const generator = createPetScriptGenerator({
    store: memoryStore(),
    storyStore: memoryStoryStore(),
    resolveTarget: () => target,
    complete: async (_target, params) => {
      prompts.push(params);
      return raw;
    },
    now: () => NOW,
    random: () => 0,
  });
  return { generator, prompts };
}

const SONG_LINES = [
  '外面下雨了',
  '正好适合唱歌',
  '点一首老歌吧',
  '就唱那首',
  '灯再暗一点',
  '开始啦',
  '谢谢你听',
  '晚安',
];

describe('v6.1 L5：演出生成（showType）', () => {
  it('showType 走模板生成演出，台词只来自模型', async () => {
    const { generator, prompts } = setup(
      JSON.stringify({ title: '雨夜电台', theme: '雨夜点歌', lines: SONG_LINES }),
    );

    const result = await generator.generate({ showType: 'song' });

    expect(result.ok).toBe(true);
    const scene = result.scenes[0]!;
    expect(result.scenes).toHaveLength(1);
    expect(scene.showType).toBe('song');
    expect(scene.id.startsWith('gen.show.song.')).toBe(true);
    expect(scene.cast).toEqual(['actor:xuetuan']);
    expect(scene.beats.some((beat) => beat.cue.kind === 'sound')).toBe(true);
    expect(scene.beats.some((beat) => beat.cue.kind === 'prop')).toBe(true);
    expect(scene.beats.some((beat) => beat.cue.kind === 'speak')).toBe(true);
    // 演出提示词与宠物的 cue 生成提示词不同
    expect(prompts[0]?.system).toContain('今晚有戏');
    expect(prompts[0]?.system).not.toContain('桌宠剧本编排器');
  });

  it('台词不足时整条拒绝，不写入队列', async () => {
    const { generator } = setup(JSON.stringify({ title: 'x', theme: 'y', lines: ['只有一句'] }));

    const result = await generator.generate({ showType: 'skit' });

    expect(result.ok).toBe(false);
    expect(result.reason).toBe('invalid');
    expect(result.scenes).toHaveLength(0);
    expect(result.issues.join('')).toContain('skit');
  });
});
