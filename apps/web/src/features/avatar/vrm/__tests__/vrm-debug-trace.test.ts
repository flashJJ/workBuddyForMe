// @vitest-environment jsdom

import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installVrmDebugProbe, removeVrmDebugProbe, type VrmDebugProbe } from '../vrm-debug';
import { VrmPoseTrace } from '../vrm-pose-trace';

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
    expect((window as any).__vrmDebugAll).toHaveLength(1);
    expect(((window as any).__vrmDebugAll[0] as VrmDebugProbe).trace).toBe(trace);

    probe?.trace.enable();
    expect(probe?.trace.status()).toMatchObject({ enabled: true });
    expect(JSON.parse(JSON.stringify(probe?.trace.snapshot()))).toBeTruthy();
    removeVrmDebugProbe(probe);
    expect((window as any).__vrmDebugAll).toHaveLength(0);
  });
});
