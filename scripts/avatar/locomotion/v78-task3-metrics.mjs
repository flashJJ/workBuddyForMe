/**
 * v7.8 Task 3 冻结口径指标（纯逻辑）：
 * - 虚拟外部路径写入 originDIP，复用 Task 1 buildV78Sample 合约；
 * - 支撑相只由高度/垂直速度判定（不读水平速度），滑移用世界 XZ/dt；
 * - 阈值/样本量/停止窗全部来自 freeze-2026-12-17.md，不在此处调参。
 */
import {
  V78_BONE_KEYS, buildV78Sample, composeWorldPoint,
} from './v78-sample.mjs';
import { getScenario } from './v78-task3-path.mjs';

export const TASK3_SAMPLE_SCHEMA = '7.8-locomotion-task3-sample-v1';

export const FROZEN_T3_THRESHOLDS = Object.freeze({
  speedRelTolerance: 0.10,
  s2DisplacementRange: [0.225, 0.275],
  s4YawToleranceDeg: 5,
  supportHeightFrac: 0.01,
  supportVerticalSpeedFrac: 0.5,
  supportPairMaxGapMs: 250,
  slipP95Frac: 0.10,
  slipReductionMin: 0.70,
  groundingP95Frac: 0.02,
  swingLiftMinFrac: 0.04,
  penetrationToleranceFrac: 0.01,
  maxFrameJumpWorld: 0.05,
  stopSettleMaxMs: 300,
  stopStaticWindowMs: [300, 800],
  stopFootStepMaxWorld: 0.002,
  minSupportPairsPerFoot: {
    'S1-const': 80, 'S2-short': 5, 'S3-stop': 5,
    'S4a-turn90': 8, 'S4b-turn180': 15, 'S5-walk30s': 200,
  },
  minCycles: { 'S1-const': 5, 'S5-walk30s': 20 },
});

export const TASK3_FREEZE_REF = 'docs/plan/archive/v7/v7.8/freeze-2026-12-17.md';

const finite = (value) => typeof value === 'number' && Number.isFinite(value);
const positive = (value) => finite(value) && value > 0 ? value : null;
export const round = (value, digits = 5) => finite(value) ? Number(value.toFixed(digits)) : null;
const percentile = (values, p) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))];
};
const median = (values) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
const mean = (values) => values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : null;
const wrapAngle = (value) => Math.atan2(Math.sin(value), Math.cos(value));

function emptyBones() {
  return Object.fromEntries(V78_BONE_KEYS.map((key) => [key, null]));
}

/**
 * 把采样 raw 合成为 Task 3 样本：真实 getSpatialContext 窗口字段 + 虚拟外部路径
 * （originDIP.x=bounds.x+virtualRoot.x/dip，originDIP.z=virtualRoot.z/dip，y=bounds.y）。
 */
export function buildTask3Sample(raw, calibration = {}, movementId = null) {
  const base = buildV78Sample(raw, calibration, movementId);
  if (!base) return null;
  const dip = positive(base.dipToMeters);
  const boundsX = finite(raw?.windowRaw?.x) ? raw.windowRaw.x : null;
  const boundsY = finite(raw?.windowRaw?.y) ? raw.windowRaw.y : null;
  const virtual = raw?.virtualRoot && finite(raw.virtualRoot.x) && finite(raw.virtualRoot.z)
    ? { x: raw.virtualRoot.x, z: raw.virtualRoot.z } : null;
  let window = base.window;
  let world = base.world;
  let worldAvailable = base.worldAvailable;
  let reason = base.reason;
  if (base.window.originDIP && dip !== null && boundsX !== null && boundsY !== null && virtual) {
    const originDIP = { x: boundsX + virtual.x / dip, y: boundsY, z: virtual.z / dip };
    window = { ...base.window, originDIP, originPhysical: null, boundsGeneration: null };
    world = emptyBones();
    if (base.worldAvailable && positive(base.modelScale) !== null) {
      for (const key of V78_BONE_KEYS) {
        world[key] = composeWorldPoint(base.local[key], originDIP, dip, base.modelScale);
      }
    } else {
      worldAvailable = false;
      reason = base.reason ?? 'unverified-calibration';
    }
  }
  const localFinite = typeof raw?.localFinite === 'boolean' ? raw.localFinite
    : V78_BONE_KEYS.every((key) => !base.local[key] ||
      [base.local[key].x, base.local[key].y, base.local[key].z].every(finite));
  return {
    ...base,
    schema: TASK3_SAMPLE_SCHEMA,
    window, world, worldAvailable, reason,
    localFinite,
    externalOriginSource: 'virtual-forward-path',
    scenarioTime: finite(raw?.scenarioTime) ? raw.scenarioTime : null,
    virtualRoot: virtual,
    virtualYaw: finite(raw?.virtualYaw) ? raw.virtualYaw : null,
    virtualSpeed: finite(raw?.virtualSpeed) ? raw.virtualSpeed : null,
    tickDt: finite(raw?.tickDt) ? raw.tickDt : null,
    command: raw?.command && typeof raw.command === 'object'
      ? { speed: raw.command.speed ?? 0, turnRate: raw.command.turnRate ?? 0 } : null,
    candidate: raw?.candidate && typeof raw.candidate === 'object' ? raw.candidate : null,
    memory: raw?.memory && typeof raw.memory === 'object' ? raw.memory : null,
  };
}

export function validateTask3Series(samples) {
  if (!Array.isArray(samples) || samples.length < 2) {
    return { ok: false, reason: 'insufficient-samples', invalidSamples: 0, generationMismatch: 0, gapFrames: 0 };
  }
  let invalidSamples = 0, generationMismatch = 0, gapFrames = 0, nonFiniteFrames = 0;
  const first = samples.find((s) => s && s.worldAvailable);
  for (let i = 0; i < samples.length; i += 1) {
    const sample = samples[i];
    if (!sample || !sample.worldAvailable || !sample.window?.originDIP) {
      invalidSamples += 1;
      continue;
    }
    if (sample.localFinite === false) nonFiniteFrames += 1;
    if (first && (sample.window.windowGeneration !== first.window.windowGeneration ||
        sample.window.geometryVersion !== first.window.geometryVersion ||
        sample.window.movementId !== first.window.movementId)) {
      generationMismatch += 1;
    }
    if (i > 0) {
      const prev = samples[i - 1];
      const dt = sample.atMs - (prev?.atMs ?? -Infinity);
      if (!(dt > 0) || dt > 250) gapFrames += 1;
    }
  }
  const reason = invalidSamples > 0 ? 'invalid-samples'
    : generationMismatch > 0 ? 'generation-mismatch'
      : nonFiniteFrames > 0 ? 'non-finite-frame' : null;
  return {
    ok: reason === null, reason, invalidSamples, generationMismatch, gapFrames, nonFiniteFrames,
  };
}

/** 单脚冻结口径分析：仅高度+垂直速度判支撑；滑移/接地/抬腿/穿地/单帧跳变。 */
export function analyzeFoot(samples, side, { legLength, groundY }) {
  const footKey = `${side}Foot`;
  const heightLimit = FROZEN_T3_THRESHOLDS.supportHeightFrac * legLength;
  const verticalLimit = FROZEN_T3_THRESHOLDS.supportVerticalSpeedFrac * legLength;
  const penetrationLimit = FROZEN_T3_THRESHOLDS.penetrationToleranceFrac * legLength;
  const flags = new Array(samples.length).fill(null);
  const slipSpeeds = [];
  const supportHeights = [];
  const swingHeights = [];
  let supportSamples = 0, supportPairs = 0, penetrationFrames = 0;
  let maxStepWorld = 0, stepOverLimit = 0;
  let previous = null;
  for (let i = 0; i < samples.length; i += 1) {
    const sample = samples[i];
    const point = sample?.worldAvailable ? sample.world?.[footKey] : null;
    if (!sample || !finite(sample.atMs) || !point || ![point.x, point.y, point.z].every(finite)) {
      flags[i] = { supported: false, h: null };
      previous = null;
      continue;
    }
    const h = point.y - groundY;
    const dtMs = previous ? sample.atMs - previous.atMs : null;
    const connected = previous !== null && finite(dtMs) && dtMs > 0 &&
      dtMs <= FROZEN_T3_THRESHOLDS.supportPairMaxGapMs;
    const vy = connected ? (point.y - previous.y) / (dtMs / 1000) : null;
    const supported = h >= -heightLimit && h <= heightLimit &&
      vy !== null && Math.abs(vy) <= verticalLimit;
    flags[i] = { supported, h };
    if (supported) {
      supportSamples += 1;
      supportHeights.push(h);
    } else {
      swingHeights.push(h);
    }
    if (supported && previous?.supported && connected) {
      const dx = point.x - previous.x;
      const dz = point.z - previous.z;
      slipSpeeds.push(Math.hypot(dx, dz) / (dtMs / 1000));
      supportPairs += 1;
    }
    if (h < -penetrationLimit) penetrationFrames += 1;
    if (previous) {
      const step = Math.hypot(point.x - previous.x, point.z - previous.z);
      maxStepWorld = Math.max(maxStepWorld, step);
      if (step > FROZEN_T3_THRESHOLDS.maxFrameJumpWorld) stepOverLimit += 1;
    }
    previous = { atMs: sample.atMs, x: point.x, y: point.y, z: point.z, supported };
  }
  const absSupportHeights = supportHeights.map((h) => Math.abs(h));
  return {
    side, validSamples: flags.filter((flag) => flag && flag.h !== null).length,
    supportSamples, supportPairs,
    slipP95WorldPerSec: percentile(slipSpeeds, 0.95),
    slipMedianWorldPerSec: median(slipSpeeds),
    supportSlipSamples: slipSpeeds.length,
    groundingP95World: percentile(absSupportHeights, 0.95),
    supportAbsHeightMedianWorld: median(absSupportHeights),
    swingMaxHeightWorld: swingHeights.length ? Math.max(...swingHeights) : null,
    swingNonSupportSamples: swingHeights.length,
    penetrationFrames, maxStepWorld, stepOverLimit, flags,
  };
}

function rootSequence(samples) {
  const rows = [];
  for (let i = 0; i < samples.length; i += 1) {
    const sample = samples[i];
    if (!sample || !finite(sample.scenarioTime) || !sample.virtualRoot ||
        !finite(sample.virtualRoot.x) || !finite(sample.virtualRoot.z)) continue;
    rows.push({
      index: i, scenarioTime: sample.scenarioTime,
      x: sample.virtualRoot.x, z: sample.virtualRoot.z,
      yaw: finite(sample.virtualYaw) ? sample.virtualYaw : null,
      speed: finite(sample.virtualSpeed) ? sample.virtualSpeed : null,
      command: sample.command ?? null,
    });
  }
  return rows;
}

function pathWindowStats(rows, fromSeconds, toSeconds, predicate = null) {
  const selected = rows.filter((row) => row.scenarioTime >= fromSeconds && row.scenarioTime <= toSeconds &&
    (!predicate || predicate(row)));
  if (selected.length < 2) return { samples: selected.length, distance: 0, seconds: 0, speed: null };
  let distance = 0;
  for (let i = 1; i < selected.length; i += 1) {
    distance += Math.hypot(selected[i].x - selected[i - 1].x, selected[i].z - selected[i - 1].z);
  }
  const seconds = selected[selected.length - 1].scenarioTime - selected[0].scenarioTime;
  return {
    samples: selected.length, distance,
    seconds, speed: seconds > 0 ? distance / seconds : null,
    firstTime: selected[0].scenarioTime, lastTime: selected[selected.length - 1].scenarioTime,
  };
}

function stopAnalysis(samples, scenario, footLeft, footRight, candidateMetrics) {
  const stopAt = scenario.stopAtSeconds;
  let settled = null;
  for (let i = 0; i < samples.length; i += 1) {
    const sample = samples[i];
    if (!sample || !finite(sample.scenarioTime) || sample.scenarioTime < stopAt) continue;
    const speed = sample.candidate?.speed ?? sample.virtualSpeed;
    if (!(finite(speed) && speed === 0)) continue;
    const left = footLeft.flags[i];
    const right = footRight.flags[i];
    if (!left?.supported || !right?.supported) continue;
    if (left.h > 0.01 * candidateMetrics.legLength || right.h > 0.01 * candidateMetrics.legLength) continue;
    settled = sample;
    break;
  }
  const settleMs = settled ? (settled.scenarioTime - stopAt) * 1000 : null;
  const staticFrom = stopAt + FROZEN_T3_THRESHOLDS.stopStaticWindowMs[0] / 1000;
  const staticTo = stopAt + FROZEN_T3_THRESHOLDS.stopStaticWindowMs[1] / 1000;
  const windowIndices = [];
  for (let i = 0; i < samples.length; i += 1) {
    const t = samples[i]?.scenarioTime;
    if (finite(t) && t >= staticFrom && t <= staticTo) windowIndices.push(i);
  }
  const windowSamples = windowIndices.map((index) => samples[index]);
  const roots = rootSequence(windowSamples);
  let maxExternalDisplacement = 0;
  if (roots.length > 0) {
    for (const row of roots) {
      maxExternalDisplacement = Math.max(maxExternalDisplacement,
        Math.hypot(row.x - roots[0].x, row.z - roots[0].z));
    }
  }
  const windowLeft = analyzeFoot(windowSamples, 'left', { legLength: candidateMetrics.legLength, groundY: candidateMetrics.groundY });
  const windowRight = analyzeFoot(windowSamples, 'right', { legLength: candidateMetrics.legLength, groundY: candidateMetrics.groundY });
  let maxFootStepWorld = 0;
  for (const side of ['left', 'right']) {
    const key = `${side}Foot`;
    for (let i = 1; i < windowSamples.length; i += 1) {
      const prev = windowSamples[i - 1]?.world?.[key];
      const cur = windowSamples[i]?.world?.[key];
      if (!prev || !cur) continue;
      const dt = windowSamples[i].scenarioTime - windowSamples[i - 1].scenarioTime;
      if (!(dt > 0)) continue;
      maxFootStepWorld = Math.max(maxFootStepWorld, Math.hypot(cur.x - prev.x, cur.z - prev.z));
    }
  }
  let heightSwingFrames = 0, snapshotSwingFrames = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const t = samples[i]?.scenarioTime;
    if (!finite(t) || t < staticFrom || t > staticTo) continue;
    const left = footLeft.flags[i];
    const right = footRight.flags[i];
    if (!left?.supported || !right?.supported) heightSwingFrames += 1;
    const support = samples[i]?.candidate?.support;
    if (support && !(support.left && support.right)) snapshotSwingFrames += 1;
  }
  const slipP95 = {
    left: windowLeft.slipP95WorldPerSec, right: windowRight.slipP95WorldPerSec,
  };
  const groundingP95 = {
    left: windowLeft.groundingP95World, right: windowRight.groundingP95World,
  };
  return {
    stopAtSeconds: stopAt,
    settled: Boolean(settled),
    settledAtSeconds: settled ? settled.scenarioTime : null,
    settleMs,
    staticWindow: [staticFrom, staticTo],
    staticSamples: windowSamples.length,
    maxExternalDisplacement,
    maxFootStepWorld,
    heightSwingFrames,
    snapshotSwingFrames,
    slipP95,
    groundingP95,
    slipPairs: { left: windowLeft.supportPairs, right: windowRight.supportPairs },
  };
}

/** 一个场景/模型/模式/轮次的冻结指标（不做 baseline 对比，由 run 检查另行判定）。 */
export function computeRunMetrics({
  scenarioName, mode, samples, calibration = {},
}) {
  const scenario = getScenario(scenarioName);
  if (!scenario) return { ok: false, reason: 'unknown-scenario' };
  const legLength = positive(calibration.legLength);
  const groundY = finite(calibration.groundY) ? calibration.groundY : null;
  if (legLength === null || groundY === null) {
    return { ok: false, reason: 'missing-frozen-calibration' };
  }
  const series = validateTask3Series(samples);
  const leftFoot = analyzeFoot(samples, 'left', { legLength, groundY });
  const rightFoot = analyzeFoot(samples, 'right', { legLength, groundY });
  const roots = rootSequence(samples);
  let maxRootStepWorld = 0, rootStepOverLimit = 0;
  for (let i = 1; i < roots.length; i += 1) {
    const step = Math.hypot(roots[i].x - roots[i - 1].x, roots[i].z - roots[i - 1].z);
    maxRootStepWorld = Math.max(maxRootStepWorld, step);
    if (step > FROZEN_T3_THRESHOLDS.maxFrameJumpWorld) rootStepOverLimit += 1;
  }
  let totalPathDistance = 0;
  for (let i = 1; i < roots.length; i += 1) {
    totalPathDistance += Math.hypot(roots[i].x - roots[i - 1].x, roots[i].z - roots[i - 1].z);
  }
  const phases = samples.map((s) => s?.candidate?.phase).filter(finite);
  let phaseAdvanceTotal = null, completeCycles = null;
  if (phases.length >= 2) {
    phaseAdvanceTotal = 0;
    for (let i = 1; i < phases.length; i += 1) {
      let delta = phases[i] - phases[i - 1];
      if (delta < -0.5) delta += 1;
      if (delta < 0) delta = 0;
      phaseAdvanceTotal += delta;
    }
    completeCycles = Math.floor(phaseAdvanceTotal + 1e-9);
  }
  const candidateSnaps = samples.map((s) => s?.candidate).filter((c) => c && typeof c === 'object');
  const degradedFrames = candidateSnaps.length && finite(candidateSnaps[candidateSnaps.length - 1].degradedFrames)
    ? Math.max(...candidateSnaps.map((c) => finite(c.degradedFrames) ? c.degradedFrames : 0)) : null;
  const solverErrors = candidateSnaps.length && finite(candidateSnaps[candidateSnaps.length - 1].errors)
    ? Math.max(...candidateSnaps.map((c) => finite(c.errors) ? c.errors : 0)) : null;
  const scenarioTimes = samples.map((s) => s?.scenarioTime).filter(finite);
  const durationSeconds = scenarioTimes.length >= 2
    ? scenarioTimes[scenarioTimes.length - 1] - scenarioTimes[0] : null;
  const metrics = {
    ok: true,
    scenario: scenarioName, mode,
    legLength, groundY,
    sampleCount: samples.length,
    validSampleCount: samples.filter((s) => s?.worldAvailable).length,
    scenarioDurationSeconds: durationSeconds,
    series,
    nanFrames: series.nonFiniteFrames,
    degradedFrames, solverErrors,
    legs: { left: { ...leftFoot, flags: undefined }, right: { ...rightFoot, flags: undefined } },
    maxRootStepWorld, rootStepOverLimit,
    totalPathDistance,
    phaseAdvanceTotal, completeCycles,
  };
  // 场景速度/位移口径
  if (scenarioName === 'S1-const' || scenarioName === 'S5-walk30s') {
    const window = scenario.steadyWindow;
    const stats = pathWindowStats(roots, window[0], window[1]);
    metrics.speed = {
      target: scenario.speedTarget, window,
      averageWorldPerSec: stats.speed, distance: stats.distance, seconds: stats.seconds,
      deviation: stats.speed === null ? null : Math.abs(stats.speed - scenario.speedTarget) / scenario.speedTarget,
    };
  } else if (scenarioName === 'S2-short') {
    const active = pathWindowStats(roots, 0, scenario.activeEndSeconds + 1e-6);
    const expectedMean = scenario.profileDistance / scenario.profileActiveSeconds;
    const meanSpeed = active.seconds > 0 ? active.distance / active.seconds : null;
    metrics.speed = {
      target: scenario.speedTarget,
      totalDisplacement: metrics.totalPathDistance,
      displacementRange: scenario.displacementRange,
      activeDistance: active.distance, activeSeconds: active.seconds,
      profileMeanSpeed: expectedMean, averageWorldPerSec: meanSpeed,
      deviation: meanSpeed === null ? null : Math.abs(meanSpeed - expectedMean) / expectedMean,
    };
  } else if (scenarioName === 'S4a-turn90' || scenarioName === 'S4b-turn180') {
    const turnRows = roots.filter((row) => row.scenarioTime <= scenario.turnEndSeconds + 1e-6);
    let yawChangeRad = 0;
    for (let i = 1; i < turnRows.length; i += 1) {
      if (turnRows[i].yaw === null || turnRows[i - 1].yaw === null) continue;
      yawChangeRad += wrapAngle(turnRows[i].yaw - turnRows[i - 1].yaw);
    }
    const steady = pathWindowStats(roots, scenario.steadyWindow[0], scenario.turnEndSeconds + 1e-6);
    metrics.speed = {
      target: scenario.speedTarget, steadyWindow: scenario.steadyWindow,
      averageWorldPerSec: steady.speed, distance: steady.distance, seconds: steady.seconds,
      deviation: steady.speed === null ? null : Math.abs(steady.speed - scenario.speedTarget) / scenario.speedTarget,
      yawChangeDeg: Math.abs(yawChangeRad) * 180 / Math.PI,
      expectedYawDeg: scenario.expectedYawDeg,
      yawDeviationDeg: Math.abs(Math.abs(yawChangeRad) * 180 / Math.PI - scenario.expectedYawDeg),
    };
  }
  if (scenarioName === 'S3-stop' && mode === 'candidate') {
    metrics.stop = stopAnalysis(samples, scenario, leftFoot, rightFoot, { legLength, groundY });
  }
  return metrics;
}

function check(id, status, value, threshold, detail) {
  return { id, status, value: value ?? null, threshold: threshold ?? null, ...(detail ? { detail } : {}) };
}

/** 单 run 冻结检查；candidate 全量，baseline 只查数据完整/速度/滑移参照所需项。 */
export function buildRunChecks({ scenarioName, mode, metrics, baselineMetrics = null }) {
  const checks = [];
  if (!metrics || !metrics.ok) {
    return [check('metrics', 'blocked', null, null, metrics?.reason ?? 'missing-metrics')];
  }
  checks.push(check('series-valid',
    metrics.series.ok && metrics.series.invalidSamples === 0 && metrics.series.generationMismatch === 0
      ? 'pass' : 'fail',
    metrics.series, { reason: metrics.series.reason, invalidSamples: metrics.series.invalidSamples,
      generationMismatch: metrics.series.generationMismatch, gapFrames: metrics.series.gapFrames }));
  checks.push(check('nan', metrics.nanFrames === 0 ? 'pass' : 'fail', metrics.nanFrames, 0));
  const scenario = getScenario(scenarioName);
  const minPairs = scenario?.minSupportPairsPerFoot ?? null;
  if (minPairs !== null) {
    const leftPairs = metrics.legs.left.supportPairs;
    const rightPairs = metrics.legs.right.supportPairs;
    const enough = leftPairs >= minPairs && rightPairs >= minPairs;
    checks.push(check('min-support-pairs', enough ? 'pass' : 'insufficient',
      { left: leftPairs, right: rightPairs }, { perFoot: minPairs }));
  }
  if (mode === 'candidate' && scenario?.minCycles) {
    const cycles = metrics.completeCycles;
    checks.push(check('min-cycles',
      cycles !== null && cycles >= scenario.minCycles ? 'pass' : 'insufficient',
      cycles, scenario.minCycles));
  }
  if (metrics.speed) {
    if (scenarioName === 'S4a-turn90' || scenarioName === 'S4b-turn180') {
      checks.push(check('speed',
        metrics.speed.deviation !== null && metrics.speed.deviation <= FROZEN_T3_THRESHOLDS.speedRelTolerance
          ? 'pass' : 'fail', round(metrics.speed.deviation, 5), FROZEN_T3_THRESHOLDS.speedRelTolerance));
      checks.push(check('yaw',
        metrics.speed.yawDeviationDeg !== null &&
        metrics.speed.yawDeviationDeg <= FROZEN_T3_THRESHOLDS.s4YawToleranceDeg ? 'pass' : 'fail',
        { yawChangeDeg: round(metrics.speed.yawChangeDeg, 3), deviationDeg: round(metrics.speed.yawDeviationDeg, 3) },
        FROZEN_T3_THRESHOLDS.s4YawToleranceDeg));
    } else if (scenarioName === 'S2-short') {
      const [lo, hi] = FROZEN_T3_THRESHOLDS.s2DisplacementRange;
      const distance = metrics.speed.totalDisplacement;
      checks.push(check('speed',
        (distance >= lo && distance <= hi) &&
        metrics.speed.deviation !== null && metrics.speed.deviation <= FROZEN_T3_THRESHOLDS.speedRelTolerance
          ? 'pass' : 'fail',
        { totalDisplacement: round(distance, 5), deviation: round(metrics.speed.deviation, 5) },
        { range: [lo, hi], relTolerance: FROZEN_T3_THRESHOLDS.speedRelTolerance }));
    } else if (metrics.speed.deviation !== null) {
      checks.push(check('speed', metrics.speed.deviation <= FROZEN_T3_THRESHOLDS.speedRelTolerance ? 'pass' : 'fail',
        round(metrics.speed.deviation, 5), FROZEN_T3_THRESHOLDS.speedRelTolerance));
    }
  }
  const jumpPass = metrics.legs.left.maxStepWorld <= FROZEN_T3_THRESHOLDS.maxFrameJumpWorld &&
    metrics.legs.right.maxStepWorld <= FROZEN_T3_THRESHOLDS.maxFrameJumpWorld &&
    metrics.maxRootStepWorld <= FROZEN_T3_THRESHOLDS.maxFrameJumpWorld;
  checks.push(check('frame-jump', jumpPass ? 'pass' : 'fail', {
    leftFoot: round(metrics.legs.left.maxStepWorld, 5),
    rightFoot: round(metrics.legs.right.maxStepWorld, 5),
    root: round(metrics.maxRootStepWorld, 5),
  }, FROZEN_T3_THRESHOLDS.maxFrameJumpWorld));
  if (mode !== 'candidate') return checks;

  checks.push(check('degraded',
    metrics.degradedFrames === 0 && metrics.solverErrors === 0 ? 'pass' : 'fail',
    { degradedFrames: metrics.degradedFrames, errors: metrics.solverErrors }, { degraded: 0, errors: 0 }));
  const leg = metrics.legLength;
  const slipAbsLimit = FROZEN_T3_THRESHOLDS.slipP95Frac * leg;
  const slipPass = ['left', 'right'].every((side) => {
    const value = metrics.legs[side].slipP95WorldPerSec;
    return value !== null && value <= slipAbsLimit;
  });
  checks.push(check('slip-abs', slipPass ? 'pass' : 'fail', {
    left: round(metrics.legs.left.slipP95WorldPerSec, 5),
    right: round(metrics.legs.right.slipP95WorldPerSec, 5),
    limit: round(slipAbsLimit, 5),
  }, round(slipAbsLimit, 5)));
  if (baselineMetrics?.ok) {
    const reductions = {};
    let reductionPass = true;
    for (const side of ['left', 'right']) {
      const baseP95 = baselineMetrics.legs[side].slipP95WorldPerSec;
      const candP95 = metrics.legs[side].slipP95WorldPerSec;
      if (baseP95 === null || baseP95 <= 0 || candP95 === null) {
        reductions[side] = null; reductionPass = false; continue;
      }
      const reduction = (baseP95 - candP95) / baseP95;
      reductions[side] = round(reduction, 5);
      if (reduction < FROZEN_T3_THRESHOLDS.slipReductionMin) reductionPass = false;
    }
    checks.push(check('slip-reduction', reductionPass ? 'pass' : 'fail', reductions,
      FROZEN_T3_THRESHOLDS.slipReductionMin));
  } else {
    checks.push(check('slip-reduction', 'blocked', null, FROZEN_T3_THRESHOLDS.slipReductionMin, 'missing-baseline'));
  }
  const groundingLimit = FROZEN_T3_THRESHOLDS.groundingP95Frac * leg;
  checks.push(check('grounding', ['left', 'right'].every((side) => {
    const value = metrics.legs[side].groundingP95World;
    return value !== null && value <= groundingLimit;
  }) ? 'pass' : 'fail', {
    left: round(metrics.legs.left.groundingP95World, 5),
    right: round(metrics.legs.right.groundingP95World, 5),
    limit: round(groundingLimit, 5),
  }, round(groundingLimit, 5)));
  const swingLimit = FROZEN_T3_THRESHOLDS.swingLiftMinFrac * leg;
  checks.push(check('swing-lift', ['left', 'right'].every((side) => {
    const value = metrics.legs[side].swingMaxHeightWorld;
    return value !== null && value >= swingLimit;
  }) ? 'pass' : 'fail', {
    left: round(metrics.legs.left.swingMaxHeightWorld, 5),
    right: round(metrics.legs.right.swingMaxHeightWorld, 5),
    min: round(swingLimit, 5),
  }, round(swingLimit, 5)));
  const penetrationTotal = metrics.legs.left.penetrationFrames + metrics.legs.right.penetrationFrames;
  checks.push(check('penetration', penetrationTotal === 0 ? 'pass' : 'fail', {
    left: metrics.legs.left.penetrationFrames, right: metrics.legs.right.penetrationFrames,
  }, 0));
  if (scenarioName === 'S3-stop') {
    const stop = metrics.stop;
    const slipLimit = FROZEN_T3_THRESHOLDS.slipP95Frac * leg;
    const groundLimit = FROZEN_T3_THRESHOLDS.groundingP95Frac * leg;
    const stopPass = Boolean(stop && stop.settled && stop.settleMs !== null &&
      stop.settleMs <= FROZEN_T3_THRESHOLDS.stopSettleMaxMs &&
      stop.staticSamples >= 2 &&
      stop.maxExternalDisplacement <= 1e-12 &&
      stop.maxFootStepWorld <= FROZEN_T3_THRESHOLDS.stopFootStepMaxWorld &&
      stop.heightSwingFrames === 0 && stop.snapshotSwingFrames === 0 &&
      ['left', 'right'].every((side) => stop.slipP95[side] !== null && stop.slipP95[side] <= slipLimit &&
        stop.groundingP95[side] !== null && stop.groundingP95[side] <= groundLimit));
    checks.push(check('stop-convergence', stop ? (stopPass ? 'pass' : 'fail') : 'insufficient',
      stop ? {
        settleMs: round(stop.settleMs, 1), staticSamples: stop.staticSamples,
        maxExternalDisplacement: round(stop.maxExternalDisplacement, 8),
        maxFootStepWorld: round(stop.maxFootStepWorld, 6),
        heightSwingFrames: stop.heightSwingFrames, snapshotSwingFrames: stop.snapshotSwingFrames,
        slipP95: { left: round(stop.slipP95.left, 5), right: round(stop.slipP95.right, 5) },
        groundingP95: { left: round(stop.groundingP95.left, 5), right: round(stop.groundingP95.right, 5) },
      } : null,
      { settleMsMax: FROZEN_T3_THRESHOLDS.stopSettleMaxMs,
        staticWindowMs: FROZEN_T3_THRESHOLDS.stopStaticWindowMs,
        footStepMax: FROZEN_T3_THRESHOLDS.stopFootStepMaxWorld,
        slipLimit: round(slipLimit, 5), groundingLimit: round(groundLimit, 5) }));
  }
  return checks;
}
