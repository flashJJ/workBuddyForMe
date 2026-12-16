import test from 'node:test';
import assert from 'node:assert/strict';
import {
  VIRTUAL_PATH_LIMITS, createVirtualPathState, getScenario, scenarioCommand,
  scenarioCommandSwitchSeconds, stepVirtualPath, TASK3_SCENARIO_NAMES,
} from './v78-task3-path.mjs';
import {
  FROZEN_T3_THRESHOLDS, analyzeFoot, buildRunChecks, buildTask3Sample,
  computeRunMetrics, validateTask3Series,
} from './v78-task3-metrics.mjs';
import {
  FROZEN_RESOURCE_BUDGETS, evaluateResourceBudgets, parseCounterOutput, summarizeCounterResult,
} from './v78-task3-resource.mjs';
import {
  aggregateTask3Decision, calibrationRecheck, FROZEN_T3_MODELS,
} from './v78-task3-decide.mjs';

const close = (actual, expected, eps = 1e-6) => assert.ok(Math.abs(actual - expected) <= eps,
  `expected ${actual} ≈ ${expected}`);

test('虚拟路径积分器：与冻结参数一致，加速/减速/限速/转向/回绕/根位移确定', () => {
  assert.deepEqual(VIRTUAL_PATH_LIMITS, {
    maxSpeed: 0.45, acceleration: 0.5, deceleration: 2.0, maxTurnRate: 1.8, maxDtSeconds: 0.1,
  });
  let state = createVirtualPathState();
  for (let i = 0; i < 20; i += 1) state = stepVirtualPath(state, { speed: 0.30, turnRate: 0 }, 0.05);
  close(state.speed, 0.30);
  close(state.x, 0, 1e-9);
  assert.ok(state.z > 0.15);
  const burst = stepVirtualPath(state, { speed: 1.0, turnRate: 5 }, 0.1);
  close(burst.speed, 0.35, 1e-9);
  assert.equal(burst.turnRate, 1.8);
  const clamped = stepVirtualPath(createVirtualPathState(), { speed: 9, turnRate: -9 }, 0.1);
  assert.equal(clamped.speed, 0.05);
  assert.equal(clamped.turnRate, -1.8);
  const stopped = stepVirtualPath({ ...createVirtualPathState(), speed: 0.3 }, { speed: 0, turnRate: 0 }, 0.1);
  close(stopped.speed, 0.1);
  const stopped2 = stepVirtualPath(stopped, { speed: 0, turnRate: 0 }, 0.1);
  close(stopped2.speed, 0);
  const turned = stepVirtualPath(createVirtualPathState(), { speed: 0, turnRate: 1.0 }, 0.1);
  close(turned.yaw, 0.1);
  close(turned.x, 0);
  const halfTurn = stepVirtualPath({ ...createVirtualPathState(), yaw: Math.PI - 0.05 }, { speed: 0, turnRate: 1 }, 0.1);
  assert.ok(halfTurn.yaw < 0);
  close(halfTurn.yaw, -Math.PI + 0.05, 1e-6);
  assert.equal(createVirtualPathState(NaN), null);
  close(createVirtualPathState(Math.PI).yaw, Math.PI);
  assert.equal(stepVirtualPath(state, { speed: 0.3, turnRate: 0 }, 0.2), null);
  assert.equal(stepVirtualPath(state, { speed: 0.3, turnRate: 0 }, -1), null);
  assert.equal(stepVirtualPath(state, { speed: -0.1, turnRate: 0 }, 0.1), null);
  assert.equal(stepVirtualPath(state, { speed: 0.3, turnRate: NaN }, 0.1), null);
});

test('场景表与冻结时长/命令一致', () => {
  assert.deepEqual([...TASK3_SCENARIO_NAMES], [
    'S1-const', 'S2-short', 'S3-stop', 'S4a-turn90', 'S4b-turn180', 'S5-walk30s', 'R-static',
  ]);
  assert.equal(getScenario('S1-const').durationSeconds, 6);
  assert.equal(getScenario('S2-short').durationSeconds, 1.708);
  assert.equal(getScenario('S3-stop').durationSeconds, 2.2);
  assert.equal(getScenario('S4a-turn90').durationSeconds, 2.071);
  assert.equal(getScenario('S4b-turn180').durationSeconds, 3.642);
  assert.equal(getScenario('S5-walk30s').durationSeconds, 30);
  assert.equal(getScenario('R-static').durationSeconds, 30);
  assert.deepEqual(scenarioCommand('S1-const', 0.5), { speed: 0.30, turnRate: 0 });
  assert.deepEqual(scenarioCommand('S2-short', 1.0), { speed: 0.30, turnRate: 0 });
  assert.deepEqual(scenarioCommand('S2-short', 1.058), { speed: 0, turnRate: 0 });
  assert.deepEqual(scenarioCommand('S3-stop', 1.19), { speed: 0.30, turnRate: 0 });
  assert.deepEqual(scenarioCommand('S3-stop', 1.2), { speed: 0, turnRate: 0 });
  assert.deepEqual(scenarioCommand('S4a-turn90', 1.5), { speed: 0.15, turnRate: 1.0 });
  assert.deepEqual(scenarioCommand('S4a-turn90', 1.571), { speed: 0, turnRate: 0 });
  assert.deepEqual(scenarioCommand('S4b-turn180', 3.0), { speed: 0.15, turnRate: 1.0 });
  assert.equal(scenarioCommandSwitchSeconds('S3-stop'), 1.2);
  assert.equal(scenarioCommandSwitchSeconds('S4b-turn180'), 3.142);
  assert.equal(scenarioCommand('S1-const', -1), null);
  assert.deepEqual(FROZEN_T3_THRESHOLDS.minSupportPairsPerFoot, {
    'S1-const': 80, 'S2-short': 5, 'S3-stop': 5,
    'S4a-turn90': 8, 'S4b-turn180': 15, 'S5-walk30s': 200,
  });
});

test('buildTask3Sample：虚拟外部路径写入 originDIP.x/z 且保留真实窗口字段', () => {
  const context = {
    x: 100, y: 500, width: 271, height: 480,
    displayId: 'display-1', geometryVersion: 1, scaleFactor: 1.75, windowGeneration: 3, observedAt: 1000,
  };
  const local = {
    root: [0, 0.9, 0], hips: [0, 0.9, 0], leftFoot: [0.08, 0.1, 0], rightFoot: [-0.08, 0.1, 0],
  };
  const raw = {
    atMs: 32, frameId: 1, frameGeneration: 1, actualDt: 0.033, elapsedTime: 1, local,
    windowRaw: context, scenarioTime: 0.033, virtualRoot: { x: 0.1, z: 0.2 },
    virtualYaw: 0.03, virtualSpeed: 0.02, tickDt: 0.033,
    command: { speed: 0.3, turnRate: 0 }, candidate: { speed: 0.02, phase: 0.02 },
    localFinite: true,
  };
  const sample = buildTask3Sample(raw, { modelScale: 0.8, legLength: 0.75, groundY: 0.05, dipToMeters: 0.004 }, 'v78-t3-S1-const-r1-1');
  assert.equal(sample.worldAvailable, true);
  const dip = 0.004;
  assert.deepEqual(sample.window.originDIP, {
    x: context.x + 0.1 / dip, y: context.y, z: 0.2 / dip,
  });
  assert.equal(sample.window.originPhysical, null);
  assert.equal(sample.window.boundsGeneration, null);
  assert.equal(sample.window.displayId, 'display-1');
  assert.equal(sample.window.geometryVersion, 1);
  assert.equal(sample.window.scaleFactor, 1.75);
  assert.equal(sample.window.windowGeneration, 3);
  assert.equal(sample.window.movementId, 'v78-t3-S1-const-r1-1');
  assert.equal(sample.externalOriginSource, 'virtual-forward-path');
  close(sample.world.leftFoot.x, (context.x + 0.1 / dip) * dip + 0.08 * 0.8);
  close(sample.world.leftFoot.z, 0.2 + 0);
  close(sample.world.leftFoot.y, 0.1 * 0.8);
  assert.equal(sample.scenarioTime, 0.033);
  assert.deepEqual(sample.virtualRoot, { x: 0.1, z: 0.2 });
  assert.equal(sample.candidate.speed, 0.02);
  const missing = buildTask3Sample({ ...raw, virtualRoot: null }, { modelScale: 0.8, dipToMeters: 0.004 }, 'm');
  assert.equal(missing.window.originDIP.x, 100);
  assert.equal(missing.window.originDIP.z, 0);
});

test('支撑相只由高度+垂直速度判定：水平滑移不改变支撑标签；滑移/接地/抬腿/穿地公式', () => {
  const legLength = 0.75;
  const groundY = 0.05;
  const make = (x, y, atMs) => ({
    atMs, worldAvailable: true,
    world: { leftFoot: { x, y, z: 0 }, rightFoot: null },
  });
  const stationary = [0, 33, 66, 99].map((at, i) => make(0.1, groundY + 0.001, at));
  const sliding = [0, 33, 66, 99].map((at, i) => make(0.1 + i * 0.01, groundY, at));
  const a = analyzeFoot(stationary, 'left', { legLength, groundY });
  const b = analyzeFoot(sliding, 'left', { legLength, groundY });
  assert.equal(a.flags[1].supported, true);
  assert.equal(b.flags[1].supported, true);
  assert.equal(a.supportPairs, 2);
  assert.equal(b.supportPairs, 2);
  close(a.slipP95WorldPerSec, 0);
  assert.ok(b.slipP95WorldPerSec > 0.25);
  close(b.slipP95WorldPerSec, 0.01 / 0.033, 1e-3);
  const lifted = [groundY, groundY + 0.01, groundY + 0.045, groundY + 0.01, groundY].map((y, i) => make(0.1, y, i * 33));
  const lift = analyzeFoot(lifted, 'left', { legLength, groundY });
  assert.equal(lift.flags[2].supported, false);
  assert.ok(lift.swingMaxHeightWorld >= 0.04);
  const probe = analyzeFoot([make(0.1, groundY - 0.02, 0), make(0.1, groundY - 0.02, 33)], 'left', { legLength, groundY });
  assert.equal(probe.penetrationFrames, 2);
  const gap = [make(0.1, groundY, 0), make(0.1, groundY, 300)];
  const gapFoot = analyzeFoot(gap, 'left', { legLength, groundY });
  assert.equal(gapFoot.supportPairs, 0);
  assert.equal(gapFoot.flags[1].supported, false);
});

test('S1/S4 合成序列：速度/位移/周期/滑移下降与冻结检查通过', () => {
  const legLength = 0.75, groundY = 0.05;
  const window = { originDIP: { x: 0, y: 0, z: 0 }, windowGeneration: 1, geometryVersion: 1,
    scaleFactor: 1.75, movementId: 'm', originPhysical: null, boundsGeneration: null, displayId: 'd' };
  const makeS1 = (mode) => {
    const samples = [];
    for (let i = 0; i <= 180; i += 1) {
      const t = i / 30;
      const rootZ = 0.3 * Math.max(0, t - 0.0);
      const planted = mode === 'candidate';
      const footZ = planted ? 0 : rootZ;
      const phase = t % 1;
      samples.push({
        atMs: i * (1000 / 30), scenarioTime: t, worldAvailable: true, localFinite: true,
        window, virtualRoot: { x: 0, z: rootZ }, virtualYaw: 0, virtualSpeed: 0.3,
        command: { speed: 0.3, turnRate: 0 },
        world: {
          leftFoot: { x: 0.1, y: groundY + 0.0005 + (planted ? 0 : 0.001), z: footZ },
          rightFoot: { x: -0.1, y: groundY + 0.0005, z: footZ },
        },
        candidate: { speed: 0.3, phase, degradedFrames: 0, errors: 0,
          support: { left: true, right: true } },
      });
    }
    return samples;
  };
  const cand = makeS1('candidate');
  const base = makeS1('baseline');
  const cm = computeRunMetrics({ scenarioName: 'S1-const', mode: 'candidate', samples: cand,
    calibration: { legLength, groundY } });
  const bm = computeRunMetrics({ scenarioName: 'S1-const', mode: 'baseline', samples: base,
    calibration: { legLength, groundY } });
  assert.equal(cm.ok, true);
  assert.ok(Math.abs(cm.speed.deviation) < 0.01);
  assert.ok(cm.completeCycles >= 5);
  assert.ok(cm.legs.left.supportPairs >= 80);
  assert.ok(cm.legs.left.slipP95WorldPerSec <= 0.1 * legLength);
  assert.ok(bm.legs.left.slipP95WorldPerSec > 0.25);
  assert.ok(cm.series.ok);
  assert.equal(cm.legs.left.maxStepWorld <= 0.05, true);
  const checks = buildRunChecks({ scenarioName: 'S1-const', mode: 'candidate', metrics: cm, baselineMetrics: bm });
  const byId = Object.fromEntries(checks.map((c) => [c.id, c.status]));
  for (const id of ['series-valid', 'nan', 'min-support-pairs', 'min-cycles', 'speed',
    'frame-jump', 'degraded', 'slip-abs', 'slip-reduction', 'grounding', 'penetration']) {
    assert.equal(byId[id], 'pass', `${id} should pass`);
  }
  // 夹具双脚全程贴地、无摆动，swing-lift 必须如实判 fail（不能伪造）。
  assert.equal(byId['swing-lift'], 'fail');
  const baseChecks = buildRunChecks({ scenarioName: 'S1-const', mode: 'baseline', metrics: bm });
  assert.equal(baseChecks.find((c) => c.id === 'series-valid').status, 'pass');
  assert.equal(baseChecks.find((c) => c.id === 'speed').status, 'pass');
  assert.equal(baseChecks.some((c) => c.id === 'degraded'), false);
});

test('S3 停止收敛与静置窗：300ms 内双支撑、外部位移 0、脚位移/滑移/接地达标', () => {
  const legLength = 0.75, groundY = 0.05;
  const window = { originDIP: { x: 0, y: 0, z: 0 }, windowGeneration: 1, geometryVersion: 1,
    scaleFactor: 1.75, movementId: 'm', originPhysical: null, boundsGeneration: null, displayId: 'd' };
  const samples = [];
  let rootZ = 0;
  for (let i = 0; i <= 66; i += 1) {
    const t = i / 30;
    const speed = t < 1.2 ? Math.min(0.3, t * 0.5) : 0;
    if (t < 1.4) rootZ += speed * (i === 0 ? 0 : 1 / 30);
    samples.push({
      atMs: i * (1000 / 30), scenarioTime: t, worldAvailable: true, localFinite: true,
      window, virtualRoot: { x: 0, z: rootZ }, virtualYaw: 0, virtualSpeed: speed,
      command: t < 1.2 ? { speed: 0.3, turnRate: 0 } : { speed: 0, turnRate: 0 },
      world: {
        leftFoot: { x: 0.1, y: groundY + 0.0004, z: 0 },
        rightFoot: { x: -0.1, y: groundY + 0.0004, z: 0 },
      },
      candidate: { speed, phase: (t % 1), degradedFrames: 0, errors: 0,
        support: { left: true, right: true } },
    });
  }
  const metrics = computeRunMetrics({ scenarioName: 'S3-stop', mode: 'candidate', samples,
    calibration: { legLength, groundY } });
  assert.equal(metrics.ok, true);
  assert.ok(metrics.stop);
  assert.equal(metrics.stop.staticSamples > 5, true);
  const checks = buildRunChecks({ scenarioName: 'S3-stop', mode: 'candidate', metrics });
  const stop = checks.find((c) => c.id === 'stop-convergence');
  assert.equal(stop.status, 'pass', JSON.stringify(stop));
  // 静置窗内仍有脚位移 -> fail（失败样本保留）。
  const badSamples = samples.map((s) => (s.scenarioTime >= 1.6 && s.scenarioTime <= 1.8
    ? { ...s, world: { ...s.world, leftFoot: { ...s.world.leftFoot, x: s.world.leftFoot.x + (s.scenarioTime - 1.6) * 0.1 } } }
    : s));
  const badMetrics = computeRunMetrics({ scenarioName: 'S3-stop', mode: 'candidate', samples: badSamples,
    calibration: { legLength, groundY } });
  const badStop = buildRunChecks({ scenarioName: 'S3-stop', mode: 'candidate', metrics: badMetrics })
    .find((c) => c.id === 'stop-convergence');
  assert.equal(badStop.status, 'fail');
});

test('validateTask3Series 标记时间缺口/非有限帧但不篡改样本', () => {
  const window = { originDIP: { x: 0, y: 0, z: 0 }, windowGeneration: 1, geometryVersion: 1,
    scaleFactor: 1.75, movementId: 'm' };
  const samples = [0, 33, 66].map((at) => ({
    atMs: at, worldAvailable: true, localFinite: true, window,
  }));
  const ok = validateTask3Series(samples);
  assert.equal(ok.ok, true);
  assert.equal(ok.gapFrames, 0);
  const gap = validateTask3Series([samples[0], { ...samples[1], atMs: 400 }, samples[2]]);
  assert.equal(gap.ok, true);
  assert.ok(gap.gapFrames >= 1);
  const nan = validateTask3Series([samples[0], { ...samples[1], localFinite: false }, samples[2]]);
  assert.equal(nan.ok, false);
  assert.equal(nan.reason, 'non-finite-frame');
});

test('资源计数器解析/汇总与冻结预算判定', () => {
  const stdout = [
    'READY {"pids":[1,2]}',
    JSON.stringify({
      ready: true, pids: [1, 2], cpuAvailable: true, gpuAvailable: true, gpuReason: null, error: null,
      samples: [
        { index: 0, cpuSum: 10, cpuInstances: 2, gpu3dSum: 4, gpuInstances: 1 },
        { index: 1, cpuSum: 20, cpuInstances: 2, gpu3dSum: 6, gpuInstances: 1 },
        { index: 2, cpuSum: 10, cpuInstances: 2, gpu3dSum: 5, gpuInstances: 1 },
      ],
    }),
  ].join('\n');
  const parsed = parseCounterOutput(stdout);
  assert.deepEqual(parsed.readyInfo, { pids: [1, 2] });
  const summary = summarizeCounterResult(parsed.result);
  assert.equal(summary.cpuAvailable, true);
  assert.equal(summary.cpuAveragePct, 13.333);
  assert.equal(summary.gpuAvailable, true);
  assert.equal(summary.gpuAveragePct, 5);
  const noGpu = summarizeCounterResult({ ...parsed.result, gpuAvailable: false, gpuReason: 'counter-error' });
  assert.equal(noGpu.gpuAvailable, false);
  assert.equal(noGpu.gpuAveragePct, null);
  assert.equal(noGpu.gpuReason, 'counter-error');

  const makeRun = (overrides = {}) => ({
    cpuAveragePct: 20, scriptDurationMsPerSec: 5, gpuAvailable: true, gpuAveragePct: 10,
    rafP95AvgMs: 2, heapPeakMB: 100, sampleIntervalP95Ms: 34,
    boundsDistinct: 1, realSetBoundsObserved: 0, virtualPathUpdateRateHz: 29.9,
    ...overrides,
  });
  const models = ['m1'];
  const pass = evaluateResourceBudgets({
    models,
    baselineByModel: { m1: [makeRun(), makeRun()] },
    candidateByModel: { m1: [makeRun({ cpuAveragePct: 25, gpuAveragePct: 13, heapPeakMB: 130 }), makeRun({ cpuAveragePct: 25, gpuAveragePct: 13, heapPeakMB: 130 })] },
  });
  assert.equal(pass.status, 'pass');
  const gpuMissing = evaluateResourceBudgets({
    models,
    baselineByModel: { m1: [makeRun(), makeRun()] },
    candidateByModel: { m1: [makeRun({ gpuAvailable: false, gpuAveragePct: null }), makeRun()] },
  });
  assert.equal(gpuMissing.status, 'unavailable');
  assert.equal(gpuMissing.checks.find((c) => c.id === 'gpu').status, 'unavailable');
  const cpuFail = evaluateResourceBudgets({
    models,
    baselineByModel: { m1: [makeRun(), makeRun()] },
    candidateByModel: { m1: [makeRun({ cpuAveragePct: 30 }), makeRun({ cpuAveragePct: 30 })] },
  });
  assert.equal(cpuFail.status, 'fail');
  assert.equal(FROZEN_RESOURCE_BUDGETS.cpuDeltaPpMax, 8);
  assert.equal(FROZEN_RESOURCE_BUDGETS.gpuDeltaPpMax, 5);
});

test('标定复核与 go/no-go/blocked 决策聚合', () => {
  const calibration = {
    modelScale: 0.913159, legLength: 0.72177, dipToMeters: 0.00393304,
    host: [271, 481], camera: { fov: 35, aspect: 271 / 481, position: [0, 0, 3] },
    windowBounds: { width: 271, height: 480 },
  };
  const feibi = calibrationRecheck({ modelToken: 'vrm:builtin:feibi', calibration });
  assert.equal(feibi.ok, true);
  const drifted = calibrationRecheck({ modelToken: 'vrm:builtin:feibi', calibration: { ...calibration, dipToMeters: 0.0041 } });
  assert.equal(drifted.ok, false);
  assert.ok(drifted.failedFields.includes('dipToMeters'));
  const vrm1Calibration = {
    ...calibration, modelScale: FROZEN_T3_MODELS['vrm:vrm-599fc2c0-b347-4b31-8bc3-1fd9ea2dc0e6.vrm'].modelScale,
    legLength: FROZEN_T3_MODELS['vrm:vrm-599fc2c0-b347-4b31-8bc3-1fd9ea2dc0e6.vrm'].legLength,
  };
  const vrm1 = calibrationRecheck({ modelToken: 'vrm:vrm-599fc2c0-b347-4b31-8bc3-1fd9ea2dc0e6.vrm', calibration: vrm1Calibration });
  assert.equal(vrm1.ok, true);
  const baseInput = () => ({
    freeze: { approved: true, approvedAt: '2026-12-17T00:52:15+08:00', approvedBy: 'user+review', thresholdsFrozen: true },
    calibrations: [feibi, vrm1],
    runs: [{
      modelToken: 'vrm:builtin:feibi', mode: 'candidate', round: 1, scenario: 'S1-const',
      checks: [{ id: 'speed', status: 'pass', value: 0.01, threshold: 0.1 }],
    }],
    resources: { status: 'pass', checks: [] },
    compatibility: { passed: true },
    naturalness: { score: 5, threshold: 4, reviewer: 'user' },
  });
  assert.equal(aggregateTask3Decision(baseInput()).verdict, 'go');
  const naturalFail = baseInput();
  naturalFail.naturalness = { score: 3, threshold: 4, reviewer: 'user' };
  assert.equal(aggregateTask3Decision(naturalFail).verdict, 'no-go');
  const naturalMissing = baseInput();
  naturalMissing.naturalness = { score: null, threshold: 4 };
  assert.equal(aggregateTask3Decision(naturalMissing).verdict, 'blocked');
  const resourceUnavailable = baseInput();
  resourceUnavailable.resources = { status: 'unavailable', checks: [{ id: 'gpu', status: 'unavailable', model: 'm' }] };
  assert.equal(aggregateTask3Decision(resourceUnavailable).verdict, 'blocked');
  const candidateFail = baseInput();
  candidateFail.runs[0].checks = [{ id: 'slip-abs', status: 'fail', value: 0.2, threshold: 0.1 }];
  assert.equal(aggregateTask3Decision(candidateFail).verdict, 'no-go');
  const calibrationBlocked = baseInput();
  calibrationBlocked.calibrations = [drifted, vrm1];
  assert.equal(aggregateTask3Decision(calibrationBlocked).verdict, 'blocked');
  const freezeMissing = baseInput();
  freezeMissing.freeze = { approved: false };
  assert.equal(aggregateTask3Decision(freezeMissing).verdict, 'blocked');
  const baselineCheck = baseInput();
  baselineCheck.runs.push({
    modelToken: 'vrm:builtin:feibi', mode: 'baseline', round: 1, scenario: 'S1-const',
    checks: [{ id: 'speed', status: 'fail', value: 0.3, threshold: 0.1 }],
  });
  assert.equal(aggregateTask3Decision(baselineCheck).verdict, 'blocked');
});
