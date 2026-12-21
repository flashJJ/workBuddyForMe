// @vitest-environment jsdom
import { act } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Scene } from '@wbfm/shared/schemas';
import { BUILT_IN_SCENES } from '@/features/avatar/registry';
import { getPetCapabilityManifest } from '../../../capabilities/manifest';
import { fakeBridge, flush, setup } from '../directive-test-fixtures';
import type { PetDirectiveDebugApi } from '../runtime/debug';

describe('v6.4 M4：场戏指令', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('内联 beats 拒绝并给出 inline detail', async () => {
    const { bridge, report, emit } = fakeBridge();
    setup(bridge);
    await act(async () => {
      emit({
        requestId: 'scene-inline',
        command: {
          kind: 'scene',
          beats: [{ at: 0, cue: { kind: 'motion', motion: 'wave' } }],
        },
      });
      await flush();
    });
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({
        requestId: 'scene-inline',
        status: 'rejected',
        reason: 'unsupported_avatar',
        detail: 'inline-scene-unsupported',
      }),
    );
  });

  it('未知 sceneId 回 unknown_capability + missing', async () => {
    const { bridge, report, emit } = fakeBridge();
    setup(bridge);
    await act(async () => {
      emit({ requestId: 'scene-unknown', command: { kind: 'scene', sceneId: 'scene.none' } });
      await flush();
    });
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({
        requestId: 'scene-unknown',
        reason: 'unknown_capability',
        missing: [{ kind: 'scene', id: 'scene.none' }],
      }),
    );
  });

  it('超出 120s 的场戏回 budget_exceeded，且不登记 claims', async () => {
    const scenes = BUILT_IN_SCENES as unknown as Scene[];
    const base = scenes.find((scene) => scene.id === 'show.dialogue.sample');
    if (!base?.beats) throw new Error('missing show.dialogue.sample');
    // v7.13：预算放大到 120s，90s 内置样例已可执行；用平移 beats 的合成场戏覆盖超预算分支
    scenes.push({
      ...base,
      id: 'scene.over-budget',
      beats: base.beats.map((beat) => ({ ...beat, at: beat.at + 125_000 })),
    });
    try {
      const { bridge, report, emit } = fakeBridge();
      setup(bridge);
      await act(async () => {
        emit({
          requestId: 'scene-long',
          command: { kind: 'scene', sceneId: 'scene.over-budget' },
        });
        await flush();
      });
      expect(report).toHaveBeenCalledWith(
        expect.objectContaining({ requestId: 'scene-long', reason: 'budget_exceeded' }),
      );
      const debugWindow = window as Window & { __petDirectiveDebug?: PetDirectiveDebugApi };
      const recent = debugWindow.__petDirectiveDebug?.snapshot().recent.at(-1);
      expect(recent).toMatchObject({ requestId: 'scene-long', intents: [] });
      expect(debugWindow.__petDirectiveDebug?.snapshot().session.claims).toEqual([]);
    } finally {
      const index = scenes.findIndex((scene) => scene.id === 'scene.over-budget');
      if (index >= 0) scenes.splice(index, 1);
    }
  });

  it('合法场戏的根 claims 逐项关联计划 Intent，并与步骤轨迹同源', async () => {
    vi.useFakeTimers();
    const { bridge, report, emit } = fakeBridge();
    const { options } = setup(bridge);
    const translate = vi.fn(() => '秘密台词');
    options.translate = translate;
    await act(async () => {
      emit({
        requestId: 'scene-claims',
        intentId: 'root-scene',
        activityId: 'act-scene',
        command: { kind: 'scene', sceneId: 'pool.morning-tea' },
      });
      await flush();
    });
    const debugWindow = window as Window & { __petDirectiveDebug?: PetDirectiveDebugApi };
    const active = debugWindow.__petDirectiveDebug?.snapshot();
    const expectedChannels = [
      ['prop'],
      ['prop'],
      ['face'],
      ['subtitle'],
      ['prop'],
      ['prop'],
    ];
    expect(active?.activities[0]).toMatchObject({
      requestId: 'scene-claims',
      intentId: 'root-scene',
      activityId: 'act-scene',
      intents: expectedChannels.map((channels, index) => expect.objectContaining({
        intentId: `root-scene:step:${index}`,
        activityId: 'act-scene',
        channels,
        generation: 0,
      })),
    });
    const claims = active?.session.claims ?? [];
    expect(claims.map((claim) => claim.key)).toEqual([
      'subtitle', 'face', 'body:upperBody', 'prop', 'root-local', 'camera', 'lighting',
    ]);
    expect(claims.map((claim) => claim.intentId)).toEqual([
      'root-scene:subtitle', 'root-scene:face', 'root-scene:body', 'root-scene:prop',
      'root-scene:root-local', 'root-scene:camera', 'root-scene:lighting',
    ]);
    expect(Object.fromEntries(claims.map((claim) => [
      claim.key,
      (claim.payload as { intentIds: string[] }).intentIds,
    ]))).toEqual({
      subtitle: ['root-scene:step:3'],
      face: ['root-scene:step:2'],
      'body:upperBody': [],
      prop: ['root-scene:step:0', 'root-scene:step:1', 'root-scene:step:4', 'root-scene:step:5'],
      'root-local': [],
      camera: [],
      lighting: [],
    });
    expect(JSON.stringify(active)).not.toContain('秘密台词');
    expect(translate).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(35_000);
      await flush();
    });
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({ requestId: 'scene-claims', status: 'completed', ok: true }),
    );
    const closed = debugWindow.__petDirectiveDebug?.snapshot();
    expect(closed?.session.claims).toEqual([]);
    const recent = closed?.recent.find((item) => item.requestId === 'scene-claims');
    expect(recent?.steps).toHaveLength(12);
    for (const step of recent?.steps ?? []) {
      expect(step.intent).toEqual({
        intentId: `root-scene:step:${step.index}`,
        channels: expectedChannels[step.index],
      });
    }
    expect(new Set(recent?.steps.filter((step) => step.status === 'completed')
      .map((step) => step.index))).toEqual(new Set([0, 1, 2, 3, 4, 5]));
    expect(translate).toHaveBeenCalledTimes(1);
  });

  it('场戏按 degrade 策略跳过单步能力失败并继续，completed 携带 degraded', async () => {
    vi.useFakeTimers();
    const { bridge, report, emit } = fakeBridge();
    const { controllerRef } = setup(bridge);
    controllerRef.current.playScriptMotion.mockReturnValue(false);
    await act(async () => {
      emit({
        requestId: 'scene-degrade',
        command: { kind: 'scene', sceneId: 'pool.desk-stretch' },
      });
      await flush();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(35_000);
      await flush();
    });
    expect(report).toHaveBeenCalledWith(expect.objectContaining({
      requestId: 'scene-degrade',
      status: 'completed',
      ok: true,
      degraded: [{ index: 0, kind: 'motion', reason: 'unsupported_avatar' }],
    }));
  });

  it('清单内场戏执行完回 completed，且可带 skipped 诊断', async () => {
    vi.useFakeTimers();
    const { bridge, report, emit } = fakeBridge();
    setup(bridge);
    const sceneId = getPetCapabilityManifest().scenes[0]!.id;
    await act(async () => {
      emit({ requestId: 'scene-ok', command: { kind: 'scene', sceneId } });
      await flush();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(35_000);
    });
    const receipt = report.mock.calls.at(-1)?.[0] as { status?: string; skipped?: unknown } | undefined;
    expect(receipt?.status).toBe('completed');
    if (receipt?.skipped) {
      expect(receipt.skipped).toEqual(
        expect.objectContaining({
          kinds: expect.any(Array),
          actors: expect.any(Array),
        }),
      );
    }
  });
});
