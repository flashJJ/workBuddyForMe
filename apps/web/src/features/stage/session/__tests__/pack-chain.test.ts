import { afterEach, describe, expect, it } from 'vitest';
import type { Cue } from '@wbfm/shared/schemas';
import {
  registerGuestCards,
  resetGuestCards,
} from '@/features/avatar/vrm/props/scene/guest-cards';
import {
  registerSceneSets,
  resetPackSceneSets,
} from '@/features/avatar/vrm/props/scene/scene-sets';
import { createScriptPrimitives } from '@/features/avatar';
import { parseGeneratedScene } from '@/features/avatar/script/generation/llm/parse';
import { buildScriptCast } from '../../script/script-cast';
import { performanceSession, sessionProblemEntries } from '../performance-session';
import { cueToIntents, type ScaleIntentPayload, type SceneIntentPayload } from '../script-intents';
import { resetSessionWriters } from '../session-writers';

/**
 * v6.13 M5：外部内容包 → 生成 → 播放 → 降级 全链路。
 *
 * 用「邻居野餐」包验证：只加 JSON/角色卡，生成器就能引用新场景组与客串，
 * 播放期由会话写入；未知引用仍然 fail-closed 进降级清单。
 */
const PACK_SCENE = {
  id: 'gen.picnic-neighbor',
  schemaVersion: 2,
  triggers: ['touch::head::tap'],
  priority: 2,
  cooldownMs: 180_000,
  interrupt: 'all',
  cast: ['actor:xuetuan', 'guest:neighbor'],
  guests: [
    {
      id: 'neighbor',
      model: 'vrm:builtin:feibi',
      name: '邻居',
      entranceAt: 2000,
      exitAt: 60_000,
    },
  ],
  beats: [
    { at: 0, cue: { kind: 'look', target: 'camera' } },
    { at: 2000, cue: { kind: 'scene', scene: 'scene.picnic', action: 'show' } },
    { at: 8000, cue: { kind: 'line', pool: 'ambient' } },
    { at: 14_000, cue: { kind: 'scale', to: 1.1, durationMs: 800 } },
    { at: 20_000, cue: { kind: 'line', pool: 'head-tap' } },
    { at: 30_000, cue: { kind: 'line', pool: 'work-rest' } },
    { at: 40_000, cue: { kind: 'scale', to: 1, durationMs: 800 } },
    { at: 50_000, cue: { kind: 'scene', scene: 'scene.picnic', action: 'hide' } },
    { at: 64_000, cue: { kind: 'wait', ms: 2000 } },
  ],
};

describe('v6.13 M5：内容包全链路', () => {
  afterEach(() => {
    performanceSession.reset();
    resetSessionWriters();
    resetGuestCards();
    resetPackSceneSets();
  });

  it('包内场景组与角色卡进入目录，生成通过统一校验', () => {
    registerGuestCards([{ id: 'neighbor', model: 'vrm:builtin:feibi', name: '邻居' }]);
    registerSceneSets([
      {
        id: 'scene.picnic',
        presets: { stage: [{ id: 'rug', x: 0, y: 0, z: 0, rotationY: 0 }] },
      },
    ]);

    const catalog = createScriptPrimitives();
    expect(catalog.scenes).toContain('scene.picnic');
    expect(catalog.guests).toContainEqual({
      id: 'neighbor',
      model: 'vrm:builtin:feibi',
      name: '邻居',
    });

    const parsed = parseGeneratedScene(
      JSON.stringify({ story: { title: '野餐', theme: '邻里', tags: ['野餐'] }, scene: PACK_SCENE }),
    );
    expect(parsed.issues).toEqual([]);
    expect(parsed.scene?.cast).toContain('guest:neighbor');
  });

  it('播放期由会话写入场景组/缩放，未知引用进降级清单', () => {
    registerGuestCards([{ id: 'neighbor', model: 'vrm:builtin:feibi', name: '邻居' }]);
    registerSceneSets([
      {
        id: 'scene.picnic',
        presets: { stage: [{ id: 'rug', x: 0, y: 0, z: 0, rotationY: 0 }] },
      },
    ]);
    const parsed = parseGeneratedScene(
      JSON.stringify({ story: { title: '野餐', theme: '邻里', tags: ['野餐'] }, scene: PACK_SCENE }),
    );
    expect(parsed.issues).toEqual([]);
    const scene = parsed.scene!;
    const cast = buildScriptCast(scene.cast, scene.guests);

    const writes: string[] = [];
    performanceSession.bind({
      scene: (intent) => writes.push(`scene:${(intent.payload as SceneIntentPayload).scene}`),
      scale: (intent) => writes.push(`scale:${(intent.payload as ScaleIntentPayload).to}`),
    });
    performanceSession.begin(scene.id);
    for (const beat of scene.beats) {
      for (const intent of cueToIntents(beat.cue, cast, beat.at)) {
        performanceSession.submit(intent);
      }
    }

    expect(writes).toEqual(['scene:scene.picnic', 'scale:1.1', 'scale:1', 'scene:null']);
    expect(sessionProblemEntries()).toEqual([]);

    // 运行期未知道具/场景组：不写、只降级
    const before = writes.length;
    for (const cue of [
      { kind: 'prop', prop: 'not-a-prop', action: 'hold' },
      { kind: 'scene', scene: 'scene.unknown', action: 'show' },
    ] as Cue[]) {
      for (const intent of cueToIntents(cue, cast, 90_000)) performanceSession.submit(intent);
    }
    expect(writes).toHaveLength(before);
    expect(sessionProblemEntries()).toContainEqual({ kind: 'prop', id: 'not-a-prop' });
    expect(sessionProblemEntries()).toContainEqual({ kind: 'scene', id: 'scene.unknown' });
  });
});
