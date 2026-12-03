import { afterEach, describe, expect, it } from 'vitest';
import type { Cue } from '@wbfm/shared/schemas';
import { scenePlacements, sceneSetIdForBehavior } from '@/features/avatar';
import { FRAME_PRIORITY, FrameLedger } from '@/features/avatar/animation/frame/ledger';
import { buildScriptCast } from '../../script/script-cast';
import { performanceSession } from '../performance-session';
import {
  cueToIntents,
  type ScaleIntentPayload,
  type SceneIntentPayload,
} from '../script-intents';
import { resetSessionWriters } from '../session-writers';

/**
 * v6.13 M5：v6.9–v6.12 行为回归。
 *
 * M2 把写路径收进会话后，用同一条用例守住历史语义：
 * 场景组所有权、行为绑定、多实例场景组、缩放、站姿让位、客串席位。
 */
describe('v6.13 M5：历史版本行为回归', () => {
  afterEach(() => {
    performanceSession.reset();
    resetSessionWriters();
  });

  it('v6.9.1：场景组按席位独占，第二个写者不落地', () => {
    const writes: (string | null)[] = [];
    performanceSession.begin('show.reg');
    performanceSession.bind({
      scene: (intent) => writes.push((intent.payload as SceneIntentPayload).scene),
    });
    const cast = buildScriptCast(['actor:xuetuan']);
    for (const intent of cueToIntents(
      { kind: 'scene', scene: 'scene.desk-work', action: 'show' } as Cue,
      cast,
      0,
    )) {
      performanceSession.submit(intent);
    }

    const conflicted = performanceSession.submit({
      owner: 'presence',
      id: 'presence-scene',
      channel: 'scene',
      key: 'scene:center',
      at: 0,
    });
    expect(conflicted.accepted).toBe(false);
    expect(writes).toEqual(['scene.desk-work']);
  });

  it('v6.9.2：行为仍绑定到场景组', () => {
    expect(sceneSetIdForBehavior('behavior.work-focus')).toBe('scene.desk-work');
    expect(sceneSetIdForBehavior('behavior.bow')).toBeNull();
  });

  it('v6.10：多实例场景组保留独立实例键', () => {
    const placements = scenePlacements('scene.meeting-room', 'stage');
    expect(placements?.map((item) => item.id)).toEqual(
      expect.arrayContaining(['chair-left', 'chair-right']),
    );
  });

  it('v6.11：缩放 cue 的 returnOnEnd 原样交给会话 writer', () => {
    const seen: ScaleIntentPayload[] = [];
    performanceSession.begin('show.scale');
    performanceSession.bind({ scale: (intent) => seen.push(intent.payload as ScaleIntentPayload) });
    const cast = buildScriptCast(['actor:xuetuan']);
    for (const intent of cueToIntents(
      { kind: 'scale', to: 1.2, durationMs: 900, returnOnEnd: false } as Cue,
      cast,
      0,
    )) {
      performanceSession.submit(intent);
    }
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ slot: 'center', to: 1.2, options: { durationMs: 900, returnOnEnd: false } });
  });

  it('v6.11.1：站姿为 base 级，行为接管腿脚后让位', () => {
    const ledger = new FrameLedger(false);
    ledger.begin();
    ledger.claim({
      region: 'leftLeg',
      owner: 'base:stage-stance',
      layer: 'base',
      mode: 'override',
      priority: FRAME_PRIORITY.idle,
      weight: 1,
    });
    ledger.claim({
      region: 'leftLeg',
      owner: 'behavior:work-focus',
      layer: 'motion',
      mode: 'override',
      priority: FRAME_PRIORITY.motion,
      weight: 1,
    });
    const snap = ledger.finish(0);
    expect(snap.regions.find((entry) => entry.region === 'leftLeg')?.winner?.owner).toBe(
      'behavior:work-focus',
    );
  });

  it('v6.12：客串占 guest1/guest2 并保留入场时间', () => {
    const cast = buildScriptCast(
      ['actor:xuetuan', 'guest:neighbor'],
      [{ id: 'neighbor', model: 'vrm:builtin:feibi', name: '邻居', entranceAt: 2000 }],
    );
    expect(cast.slotByActor.get('guest:neighbor')).toBe('guest1');
    expect(cast.guests[0]).toMatchObject({ id: 'neighbor', entranceAt: 2000 });
  });
});
