import { describe, expect, it, vi } from 'vitest';
import type { Scene } from '@wbfm/shared/schemas';
import { commitGeneratedScene } from '../commit-scene';
import { emptyStoryState, ingestStory, type StoryState } from '../story';
import type { PetScriptGenerationState } from '../state';

const NOW = 1_700_000_000_000;
const scene = {
  id: 'gen.a', triggers: ['touch::body::tap'], priority: 1, cooldownMs: 1000,
  interrupt: 'all', beats: [{ at: 0, cue: { kind: 'wait', ms: 1000 } }],
} as Scene;
const meta = { title: '茶凉', theme: '喝茶', tags: ['茶'] };
const generation: PetScriptGenerationState = {
  date: '2026-11-14', calls: 1, tokens: 10, scenes: [],
};

function setup(story: StoryState = emptyStoryState()) {
  const saved: StoryState[] = [];
  const save = vi.fn();
  const onCommitted = vi.fn();
  const result = commitGeneratedScene({
    scene, meta, state: generation, story, calls: 1, tokens: 10,
    trigger: 'manual', source: 'manual', modelId: 'mock',
  }, {
    storyStore: { load: () => story, save: (next) => saved.push(next) },
    save, nowMs: () => NOW, onCommitted,
  });
  return { result, saved, save, onCommitted };
}

describe('commitGeneratedScene 成功边界', () => {
  it('只有去重通过且 KV 保存成功后才回调，元数据不含完整剧本', () => {
    const { result, saved, save, onCommitted } = setup();
    expect(result.ok).toBe(true);
    expect(saved).toHaveLength(1);
    expect(save).toHaveBeenCalledTimes(1);
    expect(onCommitted).toHaveBeenCalledWith({ scene, meta, atMs: NOW, trigger: 'manual' });
  });

  it('重复场景在去重阶段失败，不保存剧情也不入账', () => {
    const existing = ingestStory(emptyStoryState(), 'gen.a', meta, NOW - 1000);
    const { result, saved, save, onCommitted } = setup(existing);
    expect(result.ok).toBe(false);
    expect(result.reason).toBe('invalid');
    expect(saved).toHaveLength(0);
    expect(save).toHaveBeenCalledTimes(1);
    expect(onCommitted).not.toHaveBeenCalled();
  });

  it('KV 保存抛错时不调用成功回调，避免未提交场景提前入账', () => {
    const onCommitted = vi.fn();
    expect(() => commitGeneratedScene({
      scene, meta, state: generation, story: emptyStoryState(), calls: 1, tokens: 10,
      trigger: 'manual', source: undefined, modelId: 'mock',
    }, {
      storyStore: { load: () => null, save: () => { throw new Error('kv unavailable'); } },
      save: vi.fn(), nowMs: () => NOW, onCommitted,
    })).toThrow(/kv unavailable/);
    expect(onCommitted).not.toHaveBeenCalled();
  });
});
