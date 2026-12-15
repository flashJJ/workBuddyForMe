import test from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceGaitPhase,
  gaitSupportEvents,
  gaitPhaseSequence,
  normalizeGaitPhase,
} from './gait-phase.mjs';
import { composeWindowFootSeries, windowDisplacement } from './window-foot-world.mjs';
import { computeFootMetrics } from '../locomotion-metrics.mjs';

const CALIBRATION = { dipToMeters: 0.00025, geometryVersion: 7 };
const windowAt = (atMs, x, extra = {}) => ({
  atMs, x, z: 0, windowGeneration: 3, geometryVersion: 7, movementId: 'walk-1', ...extra,
});

test('TR1.1 相位归一化、左右相差半周期、循环回绕与非法/大间隔输入确定', () => {
  assert.equal(normalizeGaitPhase(-0.25), 0.75);
  assert.equal(normalizeGaitPhase(-Number.MIN_VALUE), 0);
  assert.equal(normalizeGaitPhase(1.25), 0.25);
  assert.equal(normalizeGaitPhase(NaN), null);
  const wrapped = advanceGaitPhase(0.9, 0.1, 2);
  assert.equal(wrapped.wrapped, true);
  assert.ok(Math.abs(wrapped.phase - 0.1) < 1e-12);
  assert.equal(advanceGaitPhase(0, 0.26, 2), null);
  assert.equal(advanceGaitPhase(0, -0.1, 2), null);
  assert.equal(gaitSupportEvents(0).left.stance, true);
  assert.equal(gaitSupportEvents(0).right.stance, true, '60% 占空比允许双支撑重叠');
  assert.equal(gaitSupportEvents(0.2).left.stance, true);
  assert.equal(gaitSupportEvents(0.2).right.swing, true);
  assert.equal(gaitSupportEvents(0.7).left.swing, true);
  assert.equal(gaitSupportEvents(0.7).right.stance, true, '右脚局部相位 0.2，仍在支撑区间');
  const first = gaitPhaseSequence(0, 1 / 60, 1, 120);
  const second = gaitPhaseSequence(0, 1 / 60, 1, 120);
  assert.deepEqual(first, second);
  assert.equal(first.at(-1).index, 120);
});

test('TR1.4 静止支撑与已知滑动支撑仍由高度/垂直速度判定，水平速度不反推标签', () => {
  const rows = Array.from({ length: 11 }, (_, i) => ({
    at: i * 100,
    leftFoot: [i * 0.1, 0, 0],
    rightFoot: [0, 0, 0],
  }));
  const report = computeFootMetrics(rows, { groundY: 0 });
  assert.equal(report.leftFoot.supportSamples, 11);
  assert.equal(report.leftFoot.slippingSupportSamples, 10);
  assert.ok(Math.abs(report.leftFoot.slipSpeedMedianMps - 1) < 1e-9);
  assert.equal(report.rightFoot.slipDistanceM, 0);

  const swinging = rows.map((row, i) => ({
    ...row,
    leftFoot: [i * 0.1, i === 5 || i === 6 ? 0.3 : 0, 0],
  }));
  const lifted = computeFootMetrics(swinging, { groundY: 0 });
  assert.ok(lifted.leftFoot.supportSamples < 11);
  assert.ok(lifted.leftFoot.footHeightP95M >= 0.3);
});

test('TR1.5 窗口外部位移加到本地脚点：脚相对窗口不动时世界脚仍随窗口移动', () => {
  const rows = [0, 1, 2].map((i) => ({
    window: windowAt(i * 100, i * 100),
    localFoot: { x: 0.1, z: 0 },
  }));
  const result = composeWindowFootSeries(rows, CALIBRATION);
  assert.equal(result.available, true);
  const worldX = result.samples.map((row) => row.world.x);
  [0.1, 0.125, 0.15].forEach((expected, index) => {
    assert.ok(Math.abs(worldX[index] - expected) < 1e-12);
  });
  const displacement = windowDisplacement(rows[0].window, rows[1].window);
  assert.equal(displacement.ok, true);
  assert.ok(Math.abs(displacement.dip.x - 100) < 1e-9);

  const footInput = result.samples.map((row) => ({
    at: row.meta.atMs, leftFoot: [row.world.x, 0, row.world.z],
  }));
  const metrics = computeFootMetrics(footInput, { groundY: 0 });
  assert.equal(metrics.leftFoot.supportSamples, 3);
  assert.ok(Math.abs(metrics.leftFoot.slipSpeedMedianMps - 0.25) < 1e-9);
});

test('未标定、geometryVersion/窗口代际/movementId 变化或时间缺口不得生成世界轨迹', () => {
  const row = { window: windowAt(0, 0), localFoot: { x: 0, z: 0 } };
  assert.equal(composeWindowFootSeries([row, row], { geometryVersion: 7 }).reason,
    'unverified-calibration');
  const changedGeometry = [
    row,
    { ...row, window: windowAt(100, 100, { geometryVersion: 8 }) },
  ];
  assert.equal(composeWindowFootSeries(changedGeometry, CALIBRATION).reason,
    'unverified-calibration');
  const changedWindow = windowDisplacement(windowAt(0, 0), windowAt(100, 100, { windowGeneration: 4 }));
  assert.equal(changedWindow.reason, 'generation-mismatch');
  const changedMovement = windowDisplacement(windowAt(0, 0), windowAt(100, 100, { movementId: 'walk-2' }));
  assert.equal(changedMovement.reason, 'movement-changed');
  const gap = windowDisplacement(windowAt(0, 0), windowAt(500, 100));
  assert.equal(gap.reason, 'time-gap');

  const missingGeneration = composeWindowFootSeries([
    { window: windowAt(0, 0, { windowGeneration: null }), localFoot: { x: 0, z: 0 } },
    { window: windowAt(100, 100, { windowGeneration: null }), localFoot: { x: 0, z: 0 } },
  ], CALIBRATION);
  assert.equal(missingGeneration.reason, 'unverified-calibration');
  const seriesGap = composeWindowFootSeries([
    { window: windowAt(0, 0), localFoot: { x: 0, z: 0 } },
    { window: windowAt(100, 100), localFoot: { x: 0, z: 0 } },
    { window: windowAt(600, 200), localFoot: { x: 0, z: 0 } },
  ], CALIBRATION);
  assert.equal(seriesGap.reason, 'time-gap');
  const seriesGeneration = composeWindowFootSeries([
    { window: windowAt(0, 0), localFoot: { x: 0, z: 0 } },
    { window: windowAt(100, 100, { windowGeneration: 4 }), localFoot: { x: 0, z: 0 } },
  ], CALIBRATION);
  assert.equal(seriesGeneration.reason, 'generation-mismatch');
});
