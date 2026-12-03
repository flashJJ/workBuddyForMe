import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { VRM } from '@pixiv/three-vrm';
import { MODEL_SCALE_MAX, VrmSquash } from '../vrm-squash';

function setup() {
  const scene = new THREE.Object3D();
  scene.scale.set(2, 2, 2);
  const squash = new VrmSquash({ scene } as unknown as VRM);
  squash.captureBase();
  return { squash, scene };
}

describe('VrmSquash 表演缩放（v6.11）', () => {
  it('durationMs=0 立即生效，并在 fit 基准上相乘', () => {
    const { squash, scene } = setup();
    squash.setScale(1.2, 0);
    expect(squash.scale).toBeCloseTo(1.2);
    expect(scene.scale.x).toBeCloseTo(2.4);
    expect(scene.scale.z).toBeCloseTo(2.4);
  });

  it('桌宠模型缩放夹紧到 0.6–1.3', () => {
    const { squash } = setup();
    squash.setScale(1.8, 0);
    expect(squash.scale).toBe(MODEL_SCALE_MAX);
    squash.setScale(0.2, 0);
    expect(squash.scale).toBe(0.6);
  });

  it('refit 后按新基准重新叠回表演倍率，不丢缩放', () => {
    const { squash, scene } = setup();
    squash.setScale(1.2, 0);
    // fitVrmToCamera 写入新基准（这里模拟基准不变）
    scene.scale.set(2.4, 2.4, 2.4);
    squash.captureBase(true);
    expect(scene.scale.x).toBeCloseTo(2.88);
    squash.setScale(1, 0);
    expect(scene.scale.x).toBeCloseTo(2.4);
  });

  it('非 fit 路径（Q 版切换）捕获会除掉当前倍率，回落不漂移', () => {
    const { squash, scene } = setup();
    squash.setScale(1.2, 0);
    squash.captureBase();
    expect(scene.scale.x).toBeCloseTo(2.4);
    squash.setScale(1, 0);
    expect(scene.scale.x).toBeCloseTo(2);
  });
});
