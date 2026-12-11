import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { VRM } from '@pixiv/three-vrm';
import { VrmFaceLayer } from '../vrm-face-layer';

/** 无 KK 网格的 VRM 桩：走标准 preset 通道 */
function makeLayer(): {
  layer: VrmFaceLayer;
  values: Map<string, number>;
} {
  const values = new Map<string, number>();
  const setValue = vi.fn((name: string, value: number) => {
    values.set(name, value);
  });
  const vrm = {
    scene: new THREE.Group(),
    expressionManager: { setValue },
  } as unknown as VRM;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  return { layer: new VrmFaceLayer(vrm), values };
}

describe('VrmFaceLayer v6.18 平滑', () => {
  it('初始化时清零全部口型', () => {
    const { values } = makeLayer();
    for (const name of ['aa', 'ih', 'ou', 'ee', 'oh']) {
      expect(values.get(name)).toBe(0);
    }
  });

  it('表情从 neutral 淡入，而不是瞬间到 1', () => {
    const { layer, values } = makeLayer();
    layer.setExpression('joy', 2);

    layer.applyExpressionLayer(false, 0.06);
    const first = values.get('happy') ?? 0;
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(1);

    for (let i = 0; i < 3; i += 1) layer.applyExpressionLayer(false, 0.06);
    expect(values.get('happy')).toBe(1);
    expect(values.get('sad')).toBe(0);
  });

  it('非说话态即使电平残留，口型也会在 release 后归零', () => {
    const { layer, values } = makeLayer();
    layer.applyLipSync(true, () => 0.5, 0.1);
    expect(values.get('aa') ?? 0).toBeGreaterThan(0);

    for (let i = 0; i < 10; i += 1) layer.applyLipSync(false, () => 0.5, 0.03);
    expect(values.get('aa')).toBe(0);
  });

  it('睡眠唤醒立即清除 blink/wink，不持续闭眼到下一次眨眼', () => {
    const { layer, values } = makeLayer();
    layer.setSleeping(true);
    layer.applyBlink(0.016);
    expect(values.get('blink')).toBe(1);
    layer.setSleeping(false);
    expect(values.get('blink')).toBe(0);
    expect(values.get('winkLeft')).toBe(0);
    expect(values.get('winkRight')).toBe(0);
    layer.applyBlink(0.016);
    expect(values.get('blink') ?? 0).toBe(0);
  });

  it('说话态持续无声超过 1.5s 后停掉兜底并闭嘴', () => {
    const { layer, values } = makeLayer();
    for (let i = 0; i < 30; i += 1) layer.applyLipSync(true, () => 0, 0.1);
    expect(values.get('aa')).toBe(0);
  });
});
