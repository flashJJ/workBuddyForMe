import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { AttentionTarget } from '@wbfm/shared/schemas';
import type { PetSpatialContext } from '@wbfm/shared/pet';
import { resolveScreenAttentionDirection } from './screen-direction';

const context: PetSpatialContext = {
  windowGeneration: 2, x: -400, y: 500, width: 270, height: 480,
  displayId: 'left', geometryVersion: 7, scaleFactor: 1.5, observedAt: 1000,
};
const point = {
  space: 'dipGlobal' as const, x: -100, y: 600, displayId: 'left',
  scaleFactor: 1.5, geometryVersion: 7, observedAt: 1000,
};
function target(overrides: Partial<AttentionTarget> = {}): AttentionTarget {
  return {
    kind: 'screen-point', source: 'debug', attentionId: 'a1', generation: 1,
    observedAt: 1000, expiresAt: 5000, point, ...overrides,
  } as AttentionTarget;
}
function view(head = true) {
  const camera = new THREE.PerspectiveCamera(35, 270 / 480, 0.1, 100);
  camera.position.set(0, 1, 5);
  camera.lookAt(0, 1, 0);
  camera.updateMatrixWorld();
  const bone = new THREE.Object3D();
  bone.position.set(0, 1, 0);
  bone.updateWorldMatrix(true, false);
  return {
    camera,
    vrm: { humanoid: { getNormalizedBoneNode: () => head ? bone : null } },
  };
}
const options = { target: target(), now: 1200, context, view: view(), viewport: { width: 270, height: 480 } };

describe('screen attention direction', () => {
  it('使用全局 DIP 差值，负坐标副屏不重复减原点', () => {
    const result = resolveScreenAttentionDirection(options);
    expect(result).not.toBeNull();
    // 目标相对窗口 x=300；头部投影接近窗口中心，因此向右。
    expect(result!.yaw).toBeGreaterThan(0.2);
    expect(result!.pitch).toBeDefined();
  });

  it('跨 display/geometry、过期、yaw 目标均不使用屏幕映射', () => {
    expect(resolveScreenAttentionDirection({
      ...options, target: target({ point: { ...point, displayId: 'right' } }),
    })).toBeNull();
    expect(resolveScreenAttentionDirection({
      ...options, target: target({ point: { ...point, geometryVersion: 8 } }),
    })).toBeNull();
    expect(resolveScreenAttentionDirection({ ...options, now: 5000 })).toBeNull();
    expect(resolveScreenAttentionDirection({
      ...options, target: { kind: 'yaw', yaw: 1, source: 'debug', attentionId: 'y',
        generation: 1, observedAt: 1000, expiresAt: 5000 },
    })).toBeNull();
  });

  it('缺头骨、无上下文或非法视口返回 null，不伪造角度', () => {
    expect(resolveScreenAttentionDirection({ ...options, view: view(false) })).toBeNull();
    expect(resolveScreenAttentionDirection({ ...options, context: null })).toBeNull();
    expect(resolveScreenAttentionDirection({
      ...options, viewport: { width: 0, height: 480 },
    })).toBeNull();
  });
});
