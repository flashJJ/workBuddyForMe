import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  V78_BONE_KEYS, V78_SAMPLE_SCHEMA, V78_SERIES_SCHEMA,
  buildV78Sample, calibrateGroundY, composeWorldPoint, summarizeV78Series,
  validateV78Series, windowFromSpatialContext,
} from './v78-sample.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const context = {
  x: 100, y: 500, width: 260, height: 400,
  displayId: 'display-1', geometryVersion: 7, scaleFactor: 1.5,
  windowGeneration: 3, observedAt: 1000,
};
const calibration = { modelScale: 0.8, legLength: 0.75, dipToMeters: 0.005 };

function rawSample(atMs, overrides = {}) {
  return {
    atMs, frameId: Math.round(atMs / 16), frameGeneration: Math.round(atMs / 16),
    actualDt: 0.016, windowRaw: { ...context, observedAt: 1000 + atMs },
    local: { root: [0, 0.92, 0], hips: [0, 0.92, 0], leftKnee: [0.08, 0.5, 0],
      leftAnkle: [0.08, 0.1, 0], leftFoot: [0.08, 0.1, 0], leftToe: [0.08, 0.02, 0.05],
      rightKnee: [-0.08, 0.5, 0], rightAnkle: [-0.08, 0.1, 0], rightFoot: [-0.08, 0.1, 0],
      rightToe: [-0.08, 0.02, 0.05] },
    ...overrides,
  };
}

test('v78 头文件契约：骨骼键与 TS 域一致', async () => {
  const file = await readFile(path.resolve(here, '../../../apps/web/src/features/avatar/animation/locomotion/foot-trajectory.ts'), 'utf8');
  const match = file.match(/LOCOMOTION_BONE_KEYS = \[([\s\S]*?)\] as const/);
  assert.ok(match, '应能在 TS 域找到 LOCOMOTION_BONE_KEYS');
  const keys = [...match[1].matchAll(/'([a-zA-Z]+)'/g)].map((row) => row[1]);
  assert.deepEqual(V78_BONE_KEYS, keys);
});

test('主进程 spatial context 映射为显式窗口字段；未标定物理坐标保持 null', () => {
  const win = windowFromSpatialContext(context, 'idle-1');
  assert.deepEqual(win, {
    originDIP: { x: 100, y: 500, z: 0 }, originPhysical: null,
    displayId: 'display-1', geometryVersion: 7, scaleFactor: 1.5,
    windowGeneration: 3, boundsGeneration: null, movementId: 'idle-1',
  });
  assert.equal(windowFromSpatialContext(null, 'idle-1'), undefined);
});

test('buildV78Sample 世界合成只乘一次 modelScale，缺失项为 null', () => {
  const sample = buildV78Sample(rawSample(32), calibration, 'idle-1');
  assert.equal(sample.schema, V78_SAMPLE_SCHEMA);
  assert.equal(sample.worldAvailable, true);
  assert.equal(sample.reason, null);
  assert.deepEqual(sample.world.leftFoot, {
    x: 100 * 0.005 + 0.08 * 0.8, y: 0.1 * 0.8, z: 0,
  });
  assert.equal(sample.window.originPhysical, null);
  assert.equal(sample.window.boundsGeneration, null);
  assert.equal(sample.legLength, 0.75);
  assert.equal(sample.local.rightToe?.y, 0.02);
  const missing = buildV78Sample(rawSample(32, { local: { hips: [0, 1, 0], leftFoot: [0, 0, 0], leftToe: null } }), calibration, 'idle-1');
  assert.equal(missing.local.rightFoot, null);
  assert.equal(missing.world.rightFoot, null);
  assert.equal(missing.worldAvailable, true);
});

test('未标定或 modelScale 缺失不生成 world，也不默认 scale=1', () => {
  const noDip = buildV78Sample(rawSample(0), { ...calibration, dipToMeters: null }, 'idle-1');
  assert.equal(noDip.worldAvailable, false);
  assert.equal(noDip.reason, 'unverified-calibration');
  assert.equal(noDip.dipToMeters, null);
  assert.equal(noDip.world.leftFoot, null);
  const noScale = buildV78Sample(rawSample(0), { ...calibration, modelScale: null }, 'idle-1');
  assert.equal(noScale.worldAvailable, false);
  assert.equal(noScale.reason, 'invalid-model-scale');
  const noContext = buildV78Sample(rawSample(0, { windowRaw: null }), calibration, 'idle-1');
  assert.equal(noContext.worldAvailable, false);
  assert.equal(noContext.window.originDIP, null);
  assert.deepEqual(composeWorldPoint([0, 0, 0], { x: 0, y: 0, z: 0 }, 0.005, 1), { x: 0, y: 0, z: 0 });
  assert.equal(composeWorldPoint(null, { x: 0, y: 0, z: 0 }, 0.005, 1), null);
});

test('validateV78Series 拒绝时间缺口、代际变化与标定缺失', () => {
  const samples = [0, 16, 32, 48].map((at) => buildV78Sample(rawSample(at), calibration, 'idle-1'));
  assert.deepEqual(validateV78Series(samples), { ok: true, reason: null });
  assert.equal(validateV78Series(samples.slice(0, 1)).reason, 'insufficient-samples');
  const gap = [...samples.slice(0, 2), { ...samples[2], atMs: 400 }];
  assert.equal(validateV78Series(gap).reason, 'time-gap');
  const sameTime = [samples[0], { ...samples[1], atMs: samples[0].atMs }];
  assert.equal(validateV78Series(sameTime).reason, 'time-gap');
  const genChange = [samples[0], { ...samples[1], window: { ...samples[1].window, windowGeneration: 4 } }];
  assert.equal(validateV78Series(genChange).reason, 'generation-mismatch');
  const moveChange = [samples[0], { ...samples[1], window: { ...samples[1].window, movementId: 'idle-2' } }];
  assert.equal(validateV78Series(moveChange).reason, 'generation-mismatch');
  const uncalibrated = buildV78Sample(rawSample(0), { ...calibration, dipToMeters: null }, 'idle-1');
  assert.equal(validateV78Series([uncalibrated, uncalibrated]).reason, 'unverified-calibration');
});

test('groundY 由安静站立 P10 拟合，指标复用 v7.5 口径且无 NaN', () => {
  const samples = [0, 16, 32, 48, 64].map((at, i) => buildV78Sample(
    rawSample(at, { local: { ...rawSample(at).local, leftAnkle: [0.08, 0.1 + i * 0.001, 0],
      leftFoot: [0.08, 0.1 + i * 0.001, 0], rightAnkle: [-0.08, 0.1, 0], rightFoot: [-0.08, 0.1, 0] } }),
    calibration, 'idle-1'));
  const ground = calibrateGroundY(samples);
  assert.ok(ground);
  assert.equal(ground.method, 'quiet-idle-ankle-world-y-p10-v1');
  assert.ok(Math.abs(ground.groundY - 0.08) < 0.001);
  const summary = summarizeV78Series({
    label: 'vrm1-idle', modelToken: 'vrm:builtin:feibi', actor: 0,
    capability: { modelHash: 'a1b2c3d4', rig: 'vrm1', metaVersion: '1', actors: 1,
      bones: { hips: true, legs: true, feet: true, toes: true } },
    calibration, rawSamples: samples.map((_, i) => rawSample(i * 16)), samples,
    diagnostics: { duplicateFrames: 0 }, pageErrors: [],
  });
  assert.equal(summary.schema, V78_SERIES_SCHEMA);
  assert.equal(summary.status, 'ok');
  assert.equal(summary.seriesValidation.ok, true);
  assert.equal(summary.metrics.leftFoot.available, true);
  assert.ok(summary.metrics.leftFoot.supportSamples > 0);
  assert.equal(summary.boundsClock.distinctBounds, 1);
  assert.equal(summary.boundsClock.boundsFixed, true);
  assert.deepEqual(summary.boundsClock.boundsSizes, ['260x400']);
  assert.equal(summary.boundsClock.monotonicObservedAt, true);
  assert.equal(summary.timing.frameGenerationSamples, 5);
  assert.deepEqual(summary.boundsClock.windowGenerations, [3]);
  assert.equal(summary.motion.kneeBendDeg.left.samples, 5);
  assert.equal(summary.calibration.originPhysical, 'unverified(null)');
});

test('summary 缺失/异常不伪造数据：rejected/degraded 如实标记', () => {
  const empty = summarizeV78Series({});
  assert.equal(empty.status, 'rejected');
  assert.equal(empty.seriesValidation.reason, 'insufficient-samples');
  assert.equal(empty.calibration.groundY, null);
  assert.equal(empty.metrics, null);
  assert.equal(empty.model.hash, null);
  const raw = [0, 16].map((at) => rawSample(at));
  const missingToes = raw.map((row) => ({
    ...row, local: { ...row.local, leftToe: null, rightToe: null },
  }));
  const samples = missingToes.map((row) => buildV78Sample(row, calibration, 'idle-1'));
  const summary = summarizeV78Series({
    label: 'missing-toes', capability: { modelHash: 'deadbeef', rig: 'vrm0', metaVersion: '0', actors: 1 },
    calibration, rawSamples: missingToes, samples, diagnostics: {}, pageErrors: ['bad path C:\\secret\\file.vrm'],
  });
  assert.equal(summary.status, 'degraded');
  assert.deepEqual(summary.missingBones, ['leftToe', 'rightToe']);
  assert.equal(summary.pageErrors.length, 1);
  assert.ok(!summary.pageErrors[0].includes('C:\\secret'));
  const moved = raw.map((row, i) => ({ ...row, windowRaw: { ...row.windowRaw, x: row.windowRaw.x + i * 10 } }));
  const movedSummary = summarizeV78Series({
    capability: { modelHash: 'deadbeef', actors: 1 }, calibration,
    rawSamples: moved, samples: moved.map((row) => buildV78Sample(row, calibration, 'idle-1')),
  });
  assert.equal(movedSummary.boundsClock.distinctBounds, 2);
});
