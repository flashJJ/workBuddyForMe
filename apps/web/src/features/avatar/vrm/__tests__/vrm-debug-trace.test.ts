// @vitest-environment jsdom

import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AttentionTarget } from '@wbfm/shared/schemas';
import { installVrmDebugProbe, removeVrmDebugProbe, type VrmDebugProbe } from '../vrm-debug';
import { VrmPoseTrace } from '../vrm-pose-trace';
import { spatialDebugSnapshot } from '../pose-trace-wiring';
import { getDevAttentionTarget } from '../../performance/attention/dev-screen-store';

/** T9.2：CDP 使用的 probe.trace 必须随每个演员实例独立暴露。 */
afterEach(() => {
  delete (window as unknown as Record<string, unknown>).__vrmDebug;
  delete (window as unknown as Record<string, unknown>).__vrmDebugAll;
  vi.unstubAllEnvs();
});

describe('VrmDebugProbe trace export', () => {
  it('exposes controller.poseTrace and status through __vrmDebugAll', () => {
    vi.stubEnv('NODE_ENV', 'development');
    const trace = new VrmPoseTrace();
    const controller = {
      poseTrace: trace,
      pose: {},
      mixer: {},
      props: { debug: null },
      frames: null,
      setAttentionTarget: vi.fn(() => true),
      clearAttention: vi.fn(),
      setDevRootYaw: vi.fn(() => true),
    };
    const probe = installVrmDebugProbe(
      { scene: new THREE.Scene() } as never,
      new THREE.PerspectiveCamera(),
      controller as never,
      [],
      document.createElement('div'),
    );

    expect(probe?.trace).toBe(trace);
    expect(probe?.state().trace).toMatchObject({ enabled: false, frames: 0, events: 0 });
    expect(probe?.directives()).toBeNull();
    (window as unknown as { __petDirectiveDebug?: unknown }).__petDirectiveDebug = {
      snapshot: () => ({ activities: [{ requestId: 'r1' }] }),
    };
    expect(probe?.directives()).toMatchObject({ activities: [{ requestId: 'r1' }] });
    delete (window as unknown as { __petDirectiveDebug?: unknown }).__petDirectiveDebug;
    const win = window as unknown as { __vrmDebugAll?: VrmDebugProbe[] };
    expect(win.__vrmDebugAll).toHaveLength(1);
    expect(win.__vrmDebugAll?.[0]?.trace).toBe(trace);

    probe?.trace.enable();
    expect(probe?.trace.status()).toMatchObject({ enabled: true });
    expect(JSON.parse(JSON.stringify(probe?.trace.snapshot()))).toBeTruthy();
    removeVrmDebugProbe(probe);
    expect(win.__vrmDebugAll).toHaveLength(0);
  });

  it('spatialDebug 暴露头颈叠加与 lookAt 目标的只读快照', () => {
    const headOverlay = {
      headYaw: 0.21, headPitch: -0.08, spineYaw: 0.04,
      eyeSaccade: { yaw: 0.01, pitch: 0 }, headSaccade: { yaw: 0.02, pitch: -0.01 },
      lookAt: true, gazeTarget: [1, 2, 3],
    };
    const restSummary = { bones: 55, hash: 'a1b2c3d4', drift: 0.03 };
    const armFrame = { frameId: 9, yaw: 0.4, upper: [0, -1, 0], lower: [0, -0.2, 1] };
    const boneDebug = {
      head: { yaw: 0.1, pitch: -0.05, roll: 0.02, quat: [0.02, 0.05, 0.01, 0.998] },
      neck: { yaw: 0.03, pitch: 0.02, roll: 0, quat: [0.01, 0.015, 0, 0.9998] },
      spine: { yaw: 0.12, pitch: 0, roll: 0, quat: [0, 0.06, 0, 0.9982] },
      chain: { yaw: 0.13, pitch: -0.03, roll: 0.02 },
    };
    const snapshot = spatialDebugSnapshot({
      behavior: { id: null }, scriptMotion: null, orientationFrame: null,
      bodyYaw: 0.5, attentionDecision: null, headOverlayDebug: headOverlay, restSummary, armFrame, boneDebug,
    });
    expect(snapshot.headOverlay).toEqual(headOverlay);
    expect(snapshot.rest).toEqual(restSummary);
    expect(snapshot.arm).toEqual(armFrame);
    expect(snapshot.boneComposite).toEqual(boneDebug);
    const withParent = spatialDebugSnapshot({
      behavior: { id: null }, scriptMotion: null,
      orientationFrame: { parentWorldYaw: 0.35 } as never,
    });
    expect(withParent.parentWorldYaw).toBe(0.35);
    const bare = spatialDebugSnapshot({ behavior: { id: null }, scriptMotion: null });
    expect(bare.headOverlay).toBeNull();
    expect(bare.rest).toBeNull();
    expect(bare.arm).toBeNull();
    expect(bare.parentWorldYaw).toBeNull();
    expect(bare.boneComposite).toBeNull();
  });

  it('dev yaw 注入校验范围、单调 generation 与 TTL，clear/spatialDebug 走当前 pose', () => {
    vi.stubEnv('NODE_ENV', 'development');
    const setAttentionTarget = vi.fn((_target: AttentionTarget) => true);
    const clearAttention = vi.fn();
    const controller = {
      poseTrace: new VrmPoseTrace(), mixer: {}, props: { debug: null }, frames: null,
      pose: {
        bodyYaw: 3.2, attentionDecision: { attentionId: 'debug-yaw-1', gazeWeight: 1 },
        orientationFrame: {
          frameId: 9, attentionYaw: 1.1, movementYaw: 0, turnYaw: 1.1,
          sceneFacingCurrent: 0, sceneFacingLock: 0, rootYaw: 0,
          delta: 1.1, effectiveBodyYaw: Math.PI + 1.1,
        },
      },
      setAttentionTarget, clearAttention,
      setDevRootYaw: vi.fn(() => true),
      spatialDebug: () => ({ frameId: 9, attentionYaw: 1.1, sceneRotationY: 3.2 }),
    };
    const probe = installVrmDebugProbe(
      { scene: new THREE.Scene() } as never, new THREE.PerspectiveCamera(),
      controller as never, [], document.createElement('div'),
    )!;
    expect(probe.setRootYawDebug(Number.NaN)).toBe(false);
    expect(probe.setRootYawDebug(7)).toBe(false);
    expect(probe.setRootYawDebug(0.4)).toBe(true);
    expect(probe.setRootYawDebug(null)).toBe(true);
    expect(controller.setDevRootYaw).toHaveBeenNthCalledWith(1, 0.4);
    expect(controller.setDevRootYaw).toHaveBeenNthCalledWith(2, null);
    expect(probe.setAttentionYaw(Number.NaN)).toBe(false);
    expect(probe.setAttentionYaw(7)).toBe(false);
    expect(probe.setAttentionYaw(1.1, { ttlMs: 1000 })).toBe(true);
    expect(probe.setAttentionYaw(-0.4)).toBe(true);
    const first = setAttentionTarget.mock.calls[0]![0];
    const second = setAttentionTarget.mock.calls[1]![0];
    expect(first).toMatchObject({ kind: 'yaw', source: 'debug', yaw: 1.1, generation: 1 });
    expect(first.expiresAt! - first.observedAt).toBe(1000);
    expect(second.generation).toBe(2);
    expect(probe.spatialDebug()).toMatchObject({ frameId: 9, attentionYaw: 1.1, sceneRotationY: 3.2 });
    expect(probe.setAttentionScreenPoint!({ x: 10, y: 20, displayId: 'd', geometryVersion: 3, scaleFactor: 1.5 })).toBe(true);
    expect(getDevAttentionTarget()).toMatchObject({ point: { x: 10, y: 20, scaleFactor: 1.5, space: 'dipGlobal' } });
    expect(probe.setAttentionScreenPoint!({ x: 10, y: 20, displayId: 'd', geometryVersion: 3, scaleFactor: 0 })).toBe(false);
    probe.clearAttention();
    expect(clearAttention).toHaveBeenCalledOnce();
    removeVrmDebugProbe(probe);
    expect(controller.setDevRootYaw).toHaveBeenNthCalledWith(3, null);
  });
});
