/**
 * v7.8 Task 1 真实采样归一化：与 apps/web/.../locomotion/foot-trajectory.ts 同口径。
 * 只做纯计算：不读取窗口、不默认 scale=1/DIP=物理像素；缺失写 null/unverified。
 */
import { computeFootMetrics } from '../locomotion-metrics.mjs';
import { sanitizeSamplerText } from '../idle-presence-sample.mjs';

export const V78_SAMPLE_SCHEMA = '7.8-locomotion-sample-v1';
export const V78_SERIES_SCHEMA = '7.8-locomotion-series-v1';
export const V78_BONE_KEYS = [
  'root', 'hips', 'leftKnee', 'rightKnee', 'leftAnkle', 'rightAnkle', 'leftToe', 'rightToe', 'leftFoot', 'rightFoot',
];
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const positive = (v) => finite(v) && v > 0 ? v : null;
const nonNegInt = (v) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null;
const round = (v, d = 5) => finite(v) ? Number(v.toFixed(d)) : null;
const median = (list) => {
  if (!list.length) return null;
  const s = [...list].sort((a, b) => a - b), m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const percentile = (list, p) => {
  if (!list.length) return null;
  const s = [...list].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((s.length - 1) * p))];
};
export function readVec3(value) {
  if (Array.isArray(value)) {
    const [x, y, z] = value;
    return finite(x) && finite(y) && finite(z) ? { x, y, z } : null;
  }
  if (!value || typeof value !== 'object') return null;
  return finite(value.x) && finite(value.y) && finite(value.z)
    ? { x: value.x, y: value.y, z: value.z } : null;
}
const emptyBones = () => Object.fromEntries(V78_BONE_KEYS.map((key) => [key, null]));

export function normalizeWindowSample(input) {
  const dip = readVec3(input?.originDIP);
  const physical = readVec3(input?.originPhysical);
  return {
    originDIP: dip, originPhysical: physical,
    displayId: typeof input?.displayId === 'string' && input.displayId.length > 0 ? input.displayId : null,
    geometryVersion: nonNegInt(input?.geometryVersion),
    scaleFactor: positive(input?.scaleFactor),
    windowGeneration: nonNegInt(input?.windowGeneration),
    boundsGeneration: nonNegInt(input?.boundsGeneration),
    movementId: typeof input?.movementId === 'string' && input.movementId.length > 0 ? input.movementId : null,
  };
}

/** 主进程 getSpatialContext() → 采样窗口字段；物理坐标未标定时显式 null。 */
export function windowFromSpatialContext(context, movementId) {
  if (!context || typeof context !== 'object') return undefined;
  return {
    originDIP: { x: context.x, y: context.y, z: 0 },
    originPhysical: null,
    displayId: context.displayId,
    geometryVersion: context.geometryVersion,
    scaleFactor: context.scaleFactor,
    windowGeneration: context.windowGeneration,
    boundsGeneration: null,
    movementId,
  };
}

/** 世界 = 窗口原点 DIP × dipToMeters + 局部 × modelScale（只乘一次，不再乘 scene.scale）。 */
export function composeWorldPoint(local, windowOriginDIP, dipToMeters, modelScale) {
  const point = readVec3(local), origin = readVec3(windowOriginDIP);
  const dip = positive(dipToMeters), model = positive(modelScale);
  if (!point || !origin || dip === null || model === null) return null;
  return { x: origin.x * dip + point.x * model, y: point.y * model, z: origin.z * dip + point.z * model };
}

function calibrationValid(window, dipToMeters) {
  return Boolean(window.originDIP && window.displayId && window.geometryVersion !== null &&
    window.windowGeneration !== null && window.movementId && window.scaleFactor !== null && dipToMeters !== null);
}

/** 单帧采样，语义与 buildLocomotionSample 一致；raw.local 为 scene-local 坐标。 */
export function buildV78Sample(raw, calibration = {}, movementId = null) {
  if (!finite(raw?.atMs) || raw.atMs < 0) return null;
  const window = normalizeWindowSample(windowFromSpatialContext(raw.windowRaw, movementId ?? raw.movementId));
  const dipToMeters = positive(calibration.dipToMeters ?? raw.dipToMeters);
  const modelScale = positive(calibration.modelScale ?? raw.modelScale);
  const local = emptyBones();
  for (const key of V78_BONE_KEYS) local[key] = readVec3(raw.local?.[key]);
  const world = emptyBones();
  const worldAvailable = calibrationValid(window, dipToMeters) && modelScale !== null;
  if (worldAvailable) {
    for (const key of V78_BONE_KEYS) world[key] = composeWorldPoint(local[key], window.originDIP, dipToMeters, modelScale);
  }
  return {
    schema: V78_SAMPLE_SCHEMA, atMs: raw.atMs,
    frameId: nonNegInt(raw.frameId), frameGeneration: nonNegInt(raw.frameGeneration),
    actualDt: finite(raw.actualDt) && raw.actualDt >= 0 ? raw.actualDt : null,
    modelScale, legLength: positive(calibration.legLength ?? raw.legLength), dipToMeters,
    window, local, world, worldAvailable,
    reason: worldAvailable ? null
      : (calibrationValid(window, dipToMeters) ? 'invalid-model-scale' : 'unverified-calibration'),
  };
}

/** 序列校验：代际/标定缺口或 generation 变化时整段不可用，不输出部分轨迹。 */
export function validateV78Series(samples) {
  if (!Array.isArray(samples) || samples.length < 2) return { ok: false, reason: 'insufficient-samples' };
  const first = samples[0];
  if (!first?.worldAvailable) return { ok: false, reason: first?.reason ?? 'unverified-calibration' };
  for (let i = 1; i < samples.length; i += 1) {
    const prev = samples[i - 1], cur = samples[i];
    if (!cur || cur.atMs - prev.atMs > 250 || cur.atMs <= prev.atMs) return { ok: false, reason: 'time-gap' };
    if (!cur.worldAvailable) return { ok: false, reason: cur.reason ?? 'unverified-calibration' };
    if (cur.window.windowGeneration !== first.window.windowGeneration ||
        cur.window.geometryVersion !== first.window.geometryVersion ||
        cur.window.movementId !== first.window.movementId) {
      return { ok: false, reason: 'generation-mismatch' };
    }
  }
  return { ok: true, reason: null };
}

/** 安静站立 groundY：全部有效脚点世界 y 的 P10（与 v7.5 自动基线 groundQuantile=0.1 同口径）。 */
export function calibrateGroundY(samples) {
  const left = [], right = [];
  for (const s of samples) {
    if (!s.worldAvailable) continue;
    if (s.world.leftFoot) left.push(s.world.leftFoot.y);
    if (s.world.rightFoot) right.push(s.world.rightFoot.y);
  }
  if (left.length + right.length < 4) return null;
  return {
    groundY: round(percentile([...left, ...right], 0.1), 6),
    method: 'quiet-idle-ankle-world-y-p10-v1',
    leftP10: round(percentile(left, 0.1), 6), rightP10: round(percentile(right, 0.1), 6),
    leftMin: round(Math.min(...left), 6), rightMin: round(Math.min(...right), 6),
    samples: left.length + right.length,
  };
}

function footMetrics(samples, groundY) {
  const rows = samples.map((s) => ({
    at: s.atMs,
    ...(s.world.leftFoot ? { leftFoot: s.world.leftFoot } : {}),
    ...(s.world.rightFoot ? { rightFoot: s.world.rightFoot } : {}),
  }));
  const rootSamples = samples.map((s) => ({ at: s.atMs, position: s.world.root })).filter((r) => r.position);
  const result = computeFootMetrics({ samples: rows, rootSamples, groundY }, { groundY });
  const pickFoot = (foot) => ({
    available: foot.available, supportSamples: foot.supportSamples, supportRatio: round(foot.supportRatio, 3),
    slipSpeedMedianMps: round(foot.slipSpeedMedianMps), slipSpeedP95Mps: round(foot.slipSpeedP95Mps),
    footHeightMedianM: round(foot.footHeightMedianM), footHeightP95M: round(foot.footHeightP95M),
    groundingErrorP95M: round(foot.groundingErrorP95M),
  });
  return {
    leftFoot: pickFoot(result.leftFoot), rightFoot: pickFoot(result.rightFoot),
    root: {
      speedMedianMps: round(result.root.rootSpeedMedianMps), speedP95Mps: round(result.root.rootSpeedP95Mps),
      distanceM: round(result.root.distanceM), frameIntervalMedianMs: round(result.root.frameIntervalMedianMs, 2),
      frameIntervalP95Ms: round(result.root.frameIntervalP95Ms, 2), gapCount: result.root.gapCount,
    },
  };
}

function kneeAngleDeg(hips, knee, ankle) {
  if (!hips || !knee || !ankle) return null;
  const ax = hips.x - knee.x, ay = hips.y - knee.y, az = hips.z - knee.z;
  const bx = ankle.x - knee.x, by = ankle.y - knee.y, bz = ankle.z - knee.z;
  const la = Math.hypot(ax, ay, az), lb = Math.hypot(bx, by, bz);
  if (!(la > 0) || !(lb > 0)) return null;
  const cos = Math.max(-1, Math.min(1, (ax * bx + ay * by + az * bz) / (la * lb)));
  return Math.acos(cos) * 180 / Math.PI;
}

function motionSummary(samples) {
  const valid = samples.filter((s) => s.worldAvailable);
  const vals = (pick) => valid.map(pick).filter((v) => finite(v));
  const range = (list) => list.length ? [round(Math.min(...list)), round(Math.max(...list))] : null;
  const knee = (side) => {
    const angles = valid.map((s) => kneeAngleDeg(s.world.hips, s.world[`${side}Knee`], s.world[`${side}Ankle`])).filter(finite);
    return { samples: angles.length, minDeg: angles.length ? round(Math.min(...angles), 2) : null,
      medianDeg: round(median(angles), 2), maxDeg: angles.length ? round(Math.max(...angles), 2) : null };
  };
  return {
    worldSamples: valid.length,
    coverage: Object.fromEntries(V78_BONE_KEYS.map((key) => [key, samples.filter((s) => s.local[key]).length])),
    hipsLocalYRange: range(vals((s) => s.local.hips?.y)),
    hipsWorldYRange: range(vals((s) => s.world.hips?.y)),
    leftFootWorldYRange: range(vals((s) => s.world.leftFoot?.y)),
    rightFootWorldYRange: range(vals((s) => s.world.rightFoot?.y)),
    leftFootWorldXRange: range(vals((s) => s.world.leftFoot?.x)),
    rightFootWorldXRange: range(vals((s) => s.world.rightFoot?.x)),
    kneeBendDeg: { left: knee('left'), right: knee('right'),
      method: 'hips-knee-ankle-v1 (hips 近似大腿根，VRM 无独立 root 骨时同取 normalized hips)' },
  };
}

function boundsClockSummary(rawSamples) {
  const contexts = rawSamples.map((r) => r.windowRaw).filter(Boolean);
  const observed = contexts.map((c) => c.observedAt).filter(finite);
  const deltas = observed.slice(1).map((v, i) => v - observed[i]);
  const origins = new Set(contexts.map((c) => `${round(c.x, 2)}:${round(c.y, 2)}:${round(c.width, 2)}:${round(c.height, 2)}`));
  const sizes = [...new Set(contexts.map((c) => `${round(c.width, 2)}x${round(c.height, 2)}`))];
  return {
    samples: contexts.length,
    observedAtCount: observed.length,
    monotonicObservedAt: deltas.every((d) => d >= 0),
    observedAtDeltaMedianMs: round(median(deltas), 2),
    observedAtDeltaP95Ms: round(percentile(deltas, 0.95), 2),
    distinctBounds: origins.size,
    boundsSizes: sizes.slice(0, 4),
    boundsFixed: contexts.length > 0 && origins.size === 1,
    displayIds: [...new Set(contexts.map((c) => c.displayId).filter(Boolean))].slice(0, 4),
    geometryVersions: [...new Set(contexts.map((c) => c.geometryVersion).filter((v) => v !== undefined))].slice(0, 8),
    scaleFactors: [...new Set(contexts.map((c) => c.scaleFactor).filter(Boolean))].slice(0, 4),
    windowGenerations: [...new Set(contexts.map((c) => c.windowGeneration).filter((v) => v !== undefined))].slice(0, 8),
  };
}

/** 白名单汇总：只输出标量/范围/覆盖计数，不写入本地路径、窗口正文或原始轨迹。 */
export function summarizeV78Series(payload = {}) {
  const rawSamples = Array.isArray(payload.rawSamples) ? payload.rawSamples : [];
  const samples = Array.isArray(payload.samples) ? payload.samples : [];
  const calibration = payload.calibration && typeof payload.calibration === 'object' ? payload.calibration : {};
  const capability = payload.capability && typeof payload.capability === 'object' ? payload.capability : {};
  const diagnostics = payload.diagnostics && typeof payload.diagnostics === 'object' ? payload.diagnostics : {};
  const seriesValidation = validateV78Series(samples);
  const ground = calibrateGroundY(samples);
  const groundY = ground?.groundY ?? null;
  const dt = samples.map((s) => s.actualDt).filter(finite);
  const gaps = samples.slice(1).map((s, i) => s.atMs - samples[i].atMs);
  const frameGens = samples.map((s) => s.frameGeneration).filter(finite);
  const bounds = boundsClockSummary(rawSamples);
  const metrics = groundY !== null && samples.some((s) => s.worldAvailable) ? footMetrics(samples, groundY) : null;
  const missingBones = V78_BONE_KEYS.filter((key) => !samples.some((s) => s.local[key]));
  const status = !seriesValidation.ok ? 'rejected' : missingBones.length ? 'degraded' : 'ok';
  return {
    schema: V78_SERIES_SCHEMA,
    label: /^[\w:.-]{1,64}$/.test(payload.label ?? '') ? payload.label : null,
    status,
    model: {
      token: /^[\w:.-]{1,128}$/.test(payload.modelToken ?? '') ? payload.modelToken : null,
      hash: capability.modelHash ?? null, rig: capability.rig ?? null, metaVersion: capability.metaVersion ?? null,
      actor: Number.isInteger(payload.actor) ? payload.actor : null, probes: capability.actors ?? null,
      bones: capability.bones ?? null,
    },
    calibration: {
      modelScale: round(calibration.modelScale, 6), sceneScale: calibration.sceneScale ?? null,
      scenePosition: calibration.scenePosition ?? null,
      dipToMeters: round(calibration.dipToMeters, 8), dipToMetersMethod: calibration.dipToMetersMethod ?? null,
      pixelsPerWorldUnit: round(calibration.pixelsPerWorldUnit, 4),
      analyticDipToMeters: round(calibration.analyticDipToMeters, 8),
      host: calibration.host ?? null, camera: calibration.camera ?? null,
      modelHeightLocal: round(calibration.modelHeightLocal, 5), modelHeightWorld: round(calibration.modelHeightWorld, 5),
      modelHeightDIP: round(calibration.modelHeightDIP, 2), legLength: round(calibration.legLength, 5),
      legLengthLeft: round(calibration.legLengthLeft, 5), legLengthRight: round(calibration.legLengthRight, 5),
      groundY, groundYCalibration: ground,
      originPhysical: 'unverified(null)',
    },
    timing: {
      samples: samples.length, rawSamples: rawSamples.length,
      duplicateFrames: nonNegInt(diagnostics.duplicateFrames), durationMs: round(samples.length >= 2 ? samples.at(-1).atMs - samples[0].atMs : null, 2),
      frameGenerationSamples: frameGens.length,
      frameGenerationRange: frameGens.length ? [Math.min(...frameGens), Math.max(...frameGens)] : null,
      actualDtMedianMs: round(median(dt) === null ? null : median(dt) * 1000, 2),
      actualDtP95Ms: round(percentile(dt, 0.95) === null ? null : percentile(dt, 0.95) * 1000, 2),
      sampleIntervalMedianMs: round(median(gaps), 2), sampleIntervalP95Ms: round(percentile(gaps, 0.95), 2),
      maxGapMs: gaps.length ? round(Math.max(...gaps), 2) : null,
    },
    boundsClock: bounds,
    seriesValidation,
    motion: motionSummary(samples),
    metrics,
    missingBones,
    pageErrors: (Array.isArray(payload.pageErrors) ? payload.pageErrors : [])
      .slice(0, 5).map((row) => sanitizeSamplerText(row)),
  };
}
