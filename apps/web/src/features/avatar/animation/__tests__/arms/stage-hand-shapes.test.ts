import { describe, expect, it } from 'vitest';
import { openClosePose, stageHandBones } from '../../arms/stage-hand-shapes';

describe('舞台手指姿势', () => {
  it('静息微屈并朝中指内收，不使用张开手型', () => {
    const left = stageHandBones('left', 'rest');
    expect(left.leftIndexProximal?.z).toBeGreaterThan(0);
    expect(left.leftIndexProximal?.y).toBeGreaterThan(0);
    expect(left.leftRingProximal?.y).toBeLessThan(0);
    expect(left.leftLittleProximal?.y).toBeLessThan(left.leftRingProximal?.y ?? 0);
    expect(left.leftMiddleProximal?.y).toBe(0);
    expect(left.leftThumbMetacarpal?.y).toBeCloseTo(0.48, 6);
  });

  it('右手镜像，握拳比静息更紧且带拇指屈曲', () => {
    const rest = stageHandBones('right', 'rest');
    const fist = stageHandBones('right', 'fist');
    expect(rest.rightIndexProximal?.y).toBeLessThan(0);
    expect(fist.rightIndexProximal?.z).toBeLessThan(-1);
    expect(fist.rightThumbProximal?.z).not.toBe(0);
    expect(Math.abs(fist.rightIndexProximal?.z ?? 0)).toBeGreaterThan(Math.abs(rest.rightIndexProximal?.z ?? 0));
  });

  it('VRM1 仅翻转 curl Z，左右镜像与 spread Y 不变', () => {
    const v0 = stageHandBones('left', 'fist');
    const v1 = stageHandBones('left', 'fist', 1, 'vrm1');
    expect(v1.leftIndexProximal?.z).toBeCloseTo(-(v0.leftIndexProximal?.z ?? 0), 6);
    expect(v1.leftIndexProximal?.y).toBe(v0.leftIndexProximal?.y);
    expect(v1.leftThumbMetacarpal?.y).toBe(v0.leftThumbMetacarpal?.y);
    expect(stageHandBones('right', 'rest', 1, 'vrm1').rightIndexProximal?.z)
      .toBeCloseTo(-(stageHandBones('right', 'rest').rightIndexProximal?.z ?? 0), 6);
  });

  it('收拢—张开—收拢：中点最开，终点回到握拳', () => {
    const duration = 5_000;
    expect(openClosePose(0, duration)).toBeNull();
    expect(openClosePose(500, duration)).toMatchObject({ from: 'rest', to: 'fist' });
    expect(openClosePose(1800, duration)).toMatchObject({ from: 'fist', to: 'open' });
    expect(openClosePose(3500, duration)).toMatchObject({ from: 'open', to: 'fist' });
    expect(openClosePose(4500, duration)).toMatchObject({ from: 'fist', to: 'rest' });
    expect(openClosePose(duration, duration)).toBeNull();
  });
});
