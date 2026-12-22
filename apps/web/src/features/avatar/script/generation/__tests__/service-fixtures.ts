import type { ResolvedChatTarget } from '@wbfm/core/chat';
import type { MotionContent } from '../../../animation';
import { createPetScriptGenerator } from '../service';
import type { PetScriptGenerationState, PetScriptGenerationStore } from '../state';
import type { DailyTopics } from '../topics';

export const NOW = new Date(2026, 10, 13, 12, 0);

export const VALID_RAW = JSON.stringify({
  id: 'gen.mock-hello',
  triggers: ['touch::body::tap'],
  priority: 2,
  cooldownMs: 180_000,
  interrupt: 'all',
  beats: [
    { at: 0, cue: { kind: 'look', target: 'camera' } },
    { at: 0, cue: { kind: 'expression', tag: 'joy', holdMs: 2000 } },
    { at: 0, cue: { kind: 'line', pool: 'head-tap' } },
    { at: 12_000, cue: { kind: 'wait', ms: 2000 } },
    { at: 20_000, cue: { kind: 'motion', motion: 'motion.stance-sway' } },
    { at: 28_000, cue: { kind: 'line', pool: 'ambient' } },
    { at: 42_000, cue: { kind: 'gesture', gesture: 'nod', intensity: 0.5 } },
    { at: 56_000, cue: { kind: 'line', pool: 'work-rest' } },
    { at: 70_000, cue: { kind: 'look', target: 'camera' } },
  ],
});

function wrapper(id: string, story: Record<string, unknown>): string {
  return JSON.stringify({
    story,
    scene: {
      id,
      triggers: ['touch::body::tap'],
      priority: 2,
      cooldownMs: 180_000,
      interrupt: 'all',
      beats: [
        { at: 0, cue: { kind: 'look', target: 'camera' } },
        { at: 0, cue: { kind: 'line', pool: 'head-tap' } },
        { at: 12_000, cue: { kind: 'expression', tag: 'joy', holdMs: 1500 } },
        { at: 24_000, cue: { kind: 'wait', ms: 2000 } },
        { at: 34_000, cue: { kind: 'motion', motion: 'motion.stance-sway' } },
        { at: 44_000, cue: { kind: 'line', pool: 'ambient' } },
        { at: 58_000, cue: { kind: 'gesture', gesture: 'tilt', intensity: 0.4 } },
        { at: 72_000, cue: { kind: 'line', pool: 'work-rest' } },
      ],
    },
  });
}

export const CLIFFHANGER_RAW = wrapper('gen.tea-cooling', {
  title: '茶凉了',
  theme: '喝茶等待',
  tags: ['茶', '等待'],
  cliffhanger: '茶杯凉了还没喝',
});

export const RESOLVE_RAW = wrapper('gen.tea-drink', {
  title: '把茶喝了',
  theme: '喝茶收尾',
  tags: ['茶', '收尾'],
  resolves: '茶杯凉了还没喝',
});

export function propWrapper(id: string, story: Record<string, unknown>): string {
  return JSON.stringify({
    story,
    scene: {
      id,
      triggers: ['touch::body::tap'],
      priority: 2,
      cooldownMs: 180_000,
      interrupt: 'all',
      beats: [
        { at: 0, cue: { kind: 'look', target: 'camera' } },
        { at: 0, cue: { kind: 'line', pool: 'body-tap' } },
        { at: 10_000, cue: { kind: 'prop', prop: 'teacup', action: 'attach' } },
        { at: 20_000, cue: { kind: 'wait', ms: 1500 } },
        { at: 30_000, cue: { kind: 'expression', tag: 'smirk', holdMs: 2000 } },
        { at: 42_000, cue: { kind: 'line', pool: 'ambient' } },
        { at: 56_000, cue: { kind: 'prop', prop: 'teacup', action: 'detach' } },
        { at: 70_000, cue: { kind: 'line', pool: 'work-rest' } },
      ],
    },
  });
}

export const target = {
  model: { modelId: 'mock-model' },
  provider: {},
} as unknown as ResolvedChatTarget;

export function memoryStore(initial: unknown = null): PetScriptGenerationStore & { state: unknown } {
  const box = {
    state: initial,
    load: () => box.state,
    save: (state: PetScriptGenerationState) => {
      box.state = state;
    },
  };
  return box;
}

export function memoryStoryStore(initial: unknown = null) {
  const box = {
    state: initial,
    load: () => box.state,
    save: (state: unknown) => {
      box.state = state;
    },
  };
  return box;
}

export function setup(options: {
  raw?: string | (() => string);
  store?: PetScriptGenerationStore;
  storyStore?: ReturnType<typeof memoryStoryStore>;
  topics?: { today(): Promise<DailyTopics> };
  content?: () => MotionContent;
  fail?: Error;
} = {}) {
  const prompts: Array<{ system: string; user: string }> = [];
  const storyStore = options.storyStore ?? memoryStoryStore();
  const generator = createPetScriptGenerator({
    store: options.store ?? memoryStore(),
    storyStore,
    topics: options.topics,
    content: options.content,
    resolveTarget: () => target,
    complete: async (_target, params) => {
      prompts.push(params);
      if (options.fail) throw options.fail;
      const raw = options.raw ?? VALID_RAW;
      return typeof raw === 'function' ? raw() : raw;
    },
    now: () => NOW,
    random: () => 0,
  });
  return { generator, prompts, storyStore };
}
