import { describe, expect, it } from 'vitest';
import {
  advanceGaitPhase,
  buildLocomotionSample,
  composeWorldPoint,
  computeLocomotionMetrics,
  gaitPhaseSequence,
  gaitSupportEvents,
  normalizeGaitPhase,
  validateSampleSeries,
} from './index';

const windowBase = {
  originDIP: { x: 100, y: 500, z: 0 },
  originPhysical: { x: 150, y: 750, z: 0 },
  displayId: 'main',
  geometryVersion: 2,
  scaleFactor: 1.5,
  windowGeneration: 4,
  boundsGeneration: 9,
  movementId: 'walk-1',
};
const sampleAt = (atMs: number, x: number, extra: Record<string, unknown> = {}) => buildLocomotionSample({
  // 测试夹具保证 atMs/窗口合法，返回值非空

  atMs, frameId: atMs / 16, frameGeneration: 2, actualDt: 0.016,
  modelScale: 0.85, legLength: 0.82, dipToMeters: 0.00025,
  window: { ...windowBase, originDIP: { x: 100 + x * 0.25, y: 500, z: 0 } },
  bones: {
    root: { x: 0.1, y: 0, z: 0 }, leftFoot: { x: 0, y: 0, z: 0 }, rightFoot: { x: 0.2, y: 0, z: 0 },
    leftAnkle: { x: 0, y: 0.1, z: 0 }, leftKnee: { x: 0, y: 0.45, z: 0.02 },
  },
  ...extra,
})!;

describe('v7.8 Task 1 locomotion domain', () => {
  it('TR-1.1 相位归一化、回绕、支撑/摆动事件与确定性序列一致', () => {
    expect(normalizeGaitPhase(-0.25)).toBe(0.75);
    expect(normalizeGaitPhase(-Number.MIN_VALUE)).toBe(0);
    expect(normalizeGaitPhase(1.25)).toBe(0.25);
    expect(normalizeGaitPhase(Number.NaN)).toBeNull();
    const wrap = advanceGaitPhase(0.9, 0.1, 2);
    expect(wrap?.wrapped).toBe(true);
    expect(wrap!.phase).toBeCloseTo(0.1, 12);
    expect(advanceGaitPhase(0, 0, 1.5)?.phase).toBe(0);
    expect(advanceGaitPhase(0, 0.26, 2)).toBeNull();
    expect(advanceGaitPhase(0, -0.1, 2)).toBeNull();
    expect(gaitSupportEvents(0)?.left.stance).toBe(true);
    expect(gaitSupportEvents(0)?.right.stance).toBe(true);
    expect(gaitSupportEvents(0.7)?.left.swing).toBe(true);
    expect(gaitSupportEvents(0.7)?.right.stance).toBe(true);
    expect(gaitPhaseSequence(0, 1 / 60, 1, 60)).toEqual(gaitPhaseSequence(0, 1 / 60, 1, 60));
  });

  it('TR-1.2/1.5 采样含全部骨点/窗口/标定字段，缺失项为 null 且不默认 scale=1', () => {
    const sample = sampleAt(100, 0)!;
    expect(sample.window).toMatchObject({
      originDIP: { x: 100, y: 500, z: 0 }, originPhysical: { x: 150, y: 750, z: 0 },
      displayId: 'main', geometryVersion: 2, scaleFactor: 1.5, windowGeneration: 4,
      boundsGeneration: 9, movementId: 'walk-1',
    });
    expect(sample.local.leftFoot).toEqual({ x: 0, y: 0, z: 0 });
    expect(sample.local.rightToe).toBeNull();
    expect(sample.local.rightFoot).toEqual({ x: 0.2, y: 0, z: 0 });
    expect(sample.worldAvailable).toBe(true);
    expect(sample.actualDt).toBe(0.016);
    expect(sample.frameGeneration).toBe(2);
    expect(sample.legLength).toBe(0.82);
    const noScale = sampleAt(100, 0, { modelScale: null })!;
    expect(noScale.modelScale).toBeNull();
    expect(noScale.worldAvailable).toBe(false);
    expect(noScale.reason).toBe('invalid-model-scale');
    const noCal = sampleAt(100, 0, { dipToMeters: null, window: { ...windowBase, originPhysical: undefined } })!;
    expect(noCal.dipToMeters).toBeNull();
    expect(noCal.worldAvailable).toBe(false);
    expect(noCal.window.originPhysical).toBeNull();
    expect(noCal.reason).toBe('unverified-calibration');
  });

  it('TR-1.3 世界合成只乘一次 modelScale，指标与 v7.5 支撑/滑移口径一致', () => {
    const world = composeWorldPoint({ x: 0.2, y: 0.1, z: 0 }, { x: 100, y: 500, z: 0 }, 0.001, 1.5);
    expect(world).not.toBeNull();
    expect(world!.x).toBeCloseTo(100 * 0.001 + 0.2 * 1.5, 12);
    expect(world!.y).toBeCloseTo(0.15, 12);
    expect(world!.z).toBeCloseTo(0, 12);
    const samples = [0, 1, 2, 3, 4].map((i) => sampleAt(i * 16, i * 1));
    const report = computeLocomotionMetrics(samples, { groundY: 0 });
    expect(report.samples).toBe(5);
    expect(report.leftFoot.supportSamples).toBeGreaterThan(0);
    expect(report.averageSpeedMps).not.toBeNull();
    // 水平滑动只影响稳定/滑移分类，不改变支撑样本数
    const still = samples.map((s) => ({ ...s, world: { ...s.world, leftFoot: { x: 0, y: 0, z: 0 } } }));
    const sliding = samples.map((s, i) => ({ ...s, world: { ...s.world, leftFoot: { x: i * 0.1, y: 0, z: 0 } } }));
    const stillReport = computeLocomotionMetrics(still, { groundY: 0 });
    const slideReport = computeLocomotionMetrics(sliding, { groundY: 0 });
    expect(slideReport.leftFoot.supportSamples).toBe(stillReport.leftFoot.supportSamples);
    expect(slideReport.leftFoot.slippingSupportSamples).toBeGreaterThan(0);
    expect(stillReport.leftFoot.slippingSupportSamples).toBe(0);
  });

  it('序列代际/时间缺口/标定缺失整段拒绝', () => {
    const first = sampleAt(0, 0)!;
    const second = sampleAt(16, 1)!;
    expect(validateSampleSeries([first, second])).toEqual({ ok: true, reason: null });
    expect(validateSampleSeries([first, sampleAt(300, 2)!]).reason).toBe('time-gap');
    expect(validateSampleSeries([first, sampleAt(16, 1, { window: { ...windowBase, windowGeneration: 5 } })!]).reason)
      .toBe('generation-mismatch');
    expect(validateSampleSeries([first, sampleAt(16, 1, { window: { ...windowBase, movementId: 'walk-2' } })!]).reason)
      .toBe('generation-mismatch');
    expect(validateSampleSeries([first, sampleAt(16, 1, { dipToMeters: null })!]).reason)
      .toBe('unverified-calibration');
  });
});
