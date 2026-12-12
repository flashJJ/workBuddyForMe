/**
 * v7.5 M0 位移/足部指标：无依赖、时钟、随机数。舞台父节点 x+baseX+seatX、z*0.4；
 * scene.position 已压缩且含 baseX。scene.scale 只缩放模型，不再乘根位移；脚骨传世界坐标。
 */
export const LOCOMOTION_SCHEMA = '7.5-locomotion-metrics-v2';
export const METRICS_SCHEMA = LOCOMOTION_SCHEMA;
export const STAGE_Z_SCALE = 0.4;
export const MAX_LOCOMOTION_GAP_MS = 250;
export const DEFAULT_LOCOMOTION_THRESHOLDS = Object.freeze({ maxGapMs: 250, supportSpeedMps: 0.12,
  contactHeightM: 0.06, maxGroundPenetrationM: 0.03, maxVerticalSpeedMps: 0.3, groundQuantile: 0.1 });
const FOOT_KEYS = [
  'slipDistanceM', 'slipDistanceMedianM', 'slipDistanceP95M', 'slipSpeedMedianMps', 'slipSpeedP95Mps',
  'maxSlipSpeedMps', 'footHeightMedianM', 'footHeightP95M', 'supportFootHeightMedianM',
  'supportFootHeightP95M', 'groundingErrorMedianM', 'groundingErrorP95M',
];
// 统计口径：距离只累加连续有效段；平均速度要求全程无缺口/非法样本。
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const pick = (...values) => values.find((v) => v !== undefined);
const num = (v) => typeof v === 'number' && Number.isFinite(v) ? (Object.is(v, -0) ? 0 : v) : null;
const scaleOf = (...values) => {
  const n = num(pick(...values));
  return n !== null && n > 0 ? n : null;
};
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
function percentile(values, p) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((s.length - 1) * p))];
}
function median(values) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b), m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
function vector3(v) {
  if (Array.isArray(v)) return { x: num(v[0]), y: num(v[1]), z: num(v[2]) };
  return isObj(v) ? { x: num(v.x), y: num(v.y), z: num(v.z) } : null;
}
function yawOf(sample) {
  return num(pick(sample?.yaw, sample?.facingYaw, sample?.scene?.rotation?.y, sample?.root?.rotation?.y));
}
function angleDelta(a, b) { return Math.atan2(Math.sin(b - a), Math.cos(b - a)); }
/** 舞台点或已渲染 scene 坐标 → 世界 x/z；非法 x/z/scale/偏移返回 null。 */
export function stageToWorld(input, options = {}, seatOffsetX = 0, basePositionX = 0) {
  options = typeof options === 'number' ? { actorScale: options, seatX: seatOffsetX, baseX: basePositionX }
    : isObj(options) ? options : {};
  if (Array.isArray(input)) input = { x: input[0], z: input[1] };
  if (!isObj(input)) return null;
  const scene = isObj(input.scene) ? input.scene : {};
  const position = isObj(scene.position) ? scene.position : {};
  const sceneZ = options.space === 'scene' || input.space === 'scene' || input.sceneZ !== undefined || position.z !== undefined;
  const hasSceneX = input.sceneX !== undefined || scene.x !== undefined || position.x !== undefined;
  const x = num(pick(input.sceneX, scene.x, position.x, input.stageX, input.x));
  const z = num(sceneZ ? pick(input.sceneZ, scene.z, position.z) : pick(input.stageZ, input.z));
  const seatX = num(pick(input.seatX, input.seatOffsetX, input.xOffset, options.seatX, options.seatOffsetX, options.xOffset, 0));
  const baseX = hasSceneX ? 0 : num(pick(input.baseX, options.baseX, 0));
  if ([x, z, seatX, baseX].some((n) => n === null)) return null;
  // scale 只影响模型几何与脚骨世界坐标；父节点 position 本身已是世界单位，不能再乘。
  return { x: x + baseX + seatX, z: z * (sceneZ ? 1 : STAGE_Z_SCALE) };
}
/** 运行时 scene.position 是父节点世界坐标；只有舞台逻辑点需要 z*0.4。 */
export function rootPositionToWorld(input) {
  const raw = pick(input?.worldPosition, input?.rootPosition, input?.position,
    input?.scene?.position, input?.root?.position, input?.root, input);
  const p = vector3(raw?.position ?? raw);
  return !p || p.x === null || p.z === null ? null : { x: p.x, y: p.y, z: p.z };
}
export const stagePointToWorld = stageToWorld;
export const convertStagePoint = stageToWorld;
export function scenePositionToWorld(input, options = {}) { return stageToWorld(input, { ...options, space: 'scene' }); }

/** 已知 A→B/折线距离；任一点非法即 null，不返回部分距离。 */
export function knownPathDistance(points, options = {}) {
  const list = Array.isArray(points) ? points : points?.from && points?.to ? [points.from, points.to] : null;
  if (!list || list.length < 2) return null;
  const converted = list.map((point) => options.space === 'world' ? vector3(point) : stageToWorld(point, options));
  if (converted.some((p) => p === null || p.x === null || p.z === null)) return null;
  let total = 0;
  for (let i = 1; i < converted.length; i += 1) total += dist(converted[i - 1], converted[i]);
  return total;
}
export const pathDistance = knownPathDistance;
export function distanceBetweenStagePoints(a, b, options = {}) { return knownPathDistance([a, b], options); }
function pathPoint(sample, options) {
  if (!isObj(sample)) return null;
  const root = isObj(sample.root) ? sample.root : isObj(sample.rootPosition) ? sample.rootPosition : sample.scene?.position;
  if (sample.worldPosition !== undefined || sample.position !== undefined || sample.world === true || options.space === 'world' || root) {
    return rootPositionToWorld({ ...sample, rootPosition: root });
  }
  return stageToWorld(sample, options);
}

/** 指令窗口：保留 start 前最后一点与 end 后第一点，避免丢掉起终点。 */
export function selectCommandWindow(samples, startAt, endAt) {
  if (!Array.isArray(samples) || !Number.isFinite(startAt) || !Number.isFinite(endAt) || endAt < startAt) return [];
  const timed = samples.filter((s) => Number.isFinite(s?.at)).sort((a, b) => a.at - b.at);
  if (!timed.length) return [];
  const before = timed.filter((s) => s.at <= startAt).at(-1);
  const after = timed.find((s) => s.at >= endAt);
  const inside = timed.filter((s) => s.at >= startAt && s.at <= endAt);
  return [...new Set([...(before ? [before] : []), ...inside, ...(after ? [after] : [])])];
}

/** 根轨迹：at 为 ms；>250ms、NaN 时间/坐标均切断，重复/倒序时间戳不产生假速度。 */
export function computePathMetrics(input = [], options = {}) {
  const payload = isObj(input) ? input : { samples: input };
  const settings = { ...payload, ...options };
  const list = pick(payload.samples, payload.rootSamples, payload.pathSamples, []);
  const samples = Array.isArray(list) ? list : [];
  const maxGapMs = Math.min(250, Math.max(1, num(settings.maxGapMs) ?? 250));
  const mapped = samples.map((sample) => ({ at: num(sample?.at), p: pathPoint(sample, settings), yaw: yawOf(sample) }));
  const invalidTimes = mapped.filter((row) => row.at === null).length;
  const rows = invalidTimes ? mapped : mapped.sort((a, b) => a.at - b.at);
  const speeds = [], intervals = [], validRows = [];
  let distance = 0, activeMs = 0, gaps = 0, duplicates = 0, segments = 0, invalidPoints = 0, previous = null;
  let firstYaw = null, lastYaw = null, previousYaw = null, yawPairs = 0, yawChange = 0, yawTravel = 0, yawMaxStep = 0;
  let yawMaxStepAt = null, yawMaxStepSampleDt = null;
  for (const row of rows) {
    if (row.at === null || !row.p || row.p.x === null || row.p.z === null) { previous = null; previousYaw = null; if (row.at !== null) invalidPoints += 1; continue; }
    validRows.push(row);
    if (firstYaw === null && row.yaw !== null) firstYaw = row.yaw;
    if (row.yaw !== null) lastYaw = row.yaw;
    if (previous) {
      const dt = row.at - previous.at;
      if (dt <= 0) { duplicates += 1; previous = row; previousYaw = row.yaw; continue; }
      intervals.push(dt);
      if (dt > maxGapMs) gaps += 1;
      else {
        const step = dist(previous.p, row.p);
        distance += step; activeMs += dt; speeds.push(step / (dt / 1000)); segments += 1;
        if (row.yaw !== null && previousYaw !== null) {
          const delta = angleDelta(previousYaw, row.yaw);
          yawPairs += 1; yawChange += delta; yawTravel += Math.abs(delta);
          if (Math.abs(delta) > yawMaxStep) {
            yawMaxStep = Math.abs(delta); yawMaxStepAt = row.at; yawMaxStepSampleDt = dt;
          }
        }
      }
    }
    previous = row;
    previousYaw = row.yaw;
  }
  const firstAt = validRows[0]?.at ?? null, lastAt = validRows.at(-1)?.at ?? null;
  const durationMs = firstAt === null ? null : lastAt - firstAt;
  const complete = gaps === 0 && invalidPoints === 0 && invalidTimes === 0;
  const net = validRows.length >= 2 && complete ? dist(validRows[0].p, validRows.at(-1).p) : null;
  const knownPoints = pick(payload.knownPoints, payload.targetPath, payload.knownPath);
  return {
    samples: samples.length, validSamples: validRows.length, invalidSamples: samples.length - validRows.length,
    invalidTimestamps: invalidTimes, invalidPoints, duplicateTimestamps: duplicates,
    durationMs, activeDurationMs: activeMs || null, gapCount: gaps, segmentCount: segments,
    distanceM: segments ? distance : null, netDisplacementM: net,
    targetDistanceM: knownPoints === undefined ? null : knownPathDistance(knownPoints, settings),
    averageSpeedMps: durationMs > 0 && complete ? distance / (durationMs / 1000) : null,
    activeAverageSpeedMps: activeMs > 0 ? distance / (activeMs / 1000) : null,
    netSpeedMps: net !== null && durationMs > 0 && complete ? net / (durationMs / 1000) : null,
    rootSpeedMedianMps: median(speeds), rootSpeedP95Mps: percentile(speeds, 0.95),
    rootSpeedMaxMps: speeds.length ? Math.max(...speeds) : null,
    frameIntervalMedianMs: median(intervals), frameIntervalP95Ms: percentile(intervals, 0.95),
    frameIntervalMaxMs: intervals.length ? Math.max(...intervals) : null,
    orientation: { startYawRad: firstYaw, endYawRad: lastYaw, yawChangeRad: yawPairs ? yawChange : null,
      yawTravelRad: yawPairs ? yawTravel : null, yawMaxStepRad: yawPairs ? yawMaxStep : null,
      yawMaxStepAtMs: yawMaxStepAt, yawMaxStepSampleDtMs: yawMaxStepSampleDt },
  };
}
export const measurePathMetrics = computePathMetrics;
export const calculatePathMetrics = computePathMetrics;
function normalizeThresholds(input = {}) {
  const clamp = (value, fallback, min, max) => Math.min(max, Math.max(min, num(value) ?? fallback));
  return { maxGapMs: clamp(input.maxGapMs, 250, 1, 250),
    supportSpeedMps: clamp(pick(input.supportSpeedMps, input.maxSupportSpeedMps, input.slipSpeedThresholdMps), 0.12, 0.001, 5),
    contactHeightM: clamp(pick(input.contactHeightM, input.maxFootHeightM, input.groundToleranceM), 0.06, 0.005, 0.5),
    maxGroundPenetrationM: clamp(input.maxGroundPenetrationM, 0.03, 0, 0.3),
    maxVerticalSpeedMps: clamp(input.maxVerticalSpeedMps, 0.3, 0.01, 5), groundQuantile: clamp(input.groundQuantile, 0.1, 0, 1) };
}
function collectSide(source, side) {
  const short = side === 'leftFoot' ? 'left' : 'right';
  const direct = pick(source?.[side], source?.[short], source?.feet?.[side], source?.feet?.[short]);
  if (Array.isArray(direct)) return { present: true,
    rows: direct.map((row) => ({ at: num(row?.at), p: vector3(row?.position ?? row) })) };
  const list = Array.isArray(source) ? source : pick(source?.samples, source?.feetSamples, source?.footSamples, []);
  const samples = Array.isArray(list) ? list : [];
  let present = direct !== undefined;
  const rows = samples.map((sample) => {
    const feet = isObj(sample?.feet) ? sample.feet : {}, bones = isObj(sample?.bones) ? sample.bones : {};
    const raw = pick(sample?.[side], feet[side], feet[short], bones[side]?.worldPosition, bones[side]?.position, sample?.[short]);
    if (raw !== undefined) present = true;
    return { at: num(sample?.at), p: raw == null ? null : vector3(raw.position ?? raw) };
  });
  return { present, rows };
}
function emptyFoot(present, root) {
  const result = { available: false, bonePresent: present, validSamples: 0, supportSamples: null, stableSupportSamples: null,
    slippingSupportSamples: null, supportRatio: null, supportDurationMs: null, groundY: null, groundErrorMedianM: null, groundErrorP95M: null };
  for (const key of FOOT_KEYS) result[key] = null;
  result.rootSpeedMedianMps = root.rootSpeedMedianMps; result.rootSpeedP95Mps = root.rootSpeedP95Mps;
  result.rootMeanSpeedMps = root.averageSpeedMps;
  return result;
}
function analyzeFoot(side, groundY, t, root) {
  const result = emptyFoot(side.present, root);
  if (!side.present || !side.rows.some((row) => row.at !== null && row.p && ['x', 'y', 'z'].every((k) => row.p[k] !== null))) return result;
  result.groundY = groundY;
  const heights = [], supportHeights = [], errors = [], speeds = [], stepDistances = [];
  let supportedCount = 0, stable = 0, slipping = 0, supportMs = 0, totalSlip = 0, previous = null;
  const invalidTimes = side.rows.some((row) => row.at === null);
  const ordered = invalidTimes ? side.rows : side.rows.sort((a, b) => a.at - b.at);
  for (const row of ordered) {
    if (row.at === null) { previous = null; continue; }
    const p = row.p;
    if (!p || p.x === null || p.y === null || p.z === null) { previous = null; continue; }
    result.validSamples += 1;
    const height = groundY === null ? null : p.y - groundY;
    if (height !== null) heights.push(height);
    const dt = previous && row.at > previous.at ? row.at - previous.at : 0;
    const connected = dt > 0 && dt <= t.maxGapMs;
    const speed = connected ? dist(previous.p, p) / (dt / 1000) : null;
    const vertical = connected ? (p.y - previous.p.y) / (dt / 1000) : null;
    const supported = height !== null && height <= t.contactHeightM && height >= -t.maxGroundPenetrationM
      && (vertical === null || Math.abs(vertical) <= t.maxVerticalSpeedMps);
    if (supported) {
      supportedCount += 1;
      if (speed !== null && speed <= t.supportSpeedMps) stable += 1;
      if (speed !== null && speed > t.supportSpeedMps) slipping += 1;
      supportHeights.push(height); errors.push(Math.abs(height));
      if (connected && previous.supported) {
        const step = dist(previous.p, p);
        supportMs += dt; totalSlip += step; stepDistances.push(step); speeds.push(speed);
      }
    }
    previous = { at: row.at, p, supported };
  }
  Object.assign(result, {
    available: true, supportSamples: supportedCount, stableSupportSamples: stable, slippingSupportSamples: slipping,
    supportRatio: supportedCount / result.validSamples, supportDurationMs: supportMs || 0,
    slipDistanceM: stepDistances.length ? totalSlip : null,
    slipDistanceMedianM: median(stepDistances), slipDistanceP95M: percentile(stepDistances, 0.95),
    slipSpeedMedianMps: median(speeds), slipSpeedP95Mps: percentile(speeds, 0.95),
    maxSlipSpeedMps: speeds.length ? Math.max(...speeds) : null,
    footHeightMedianM: median(heights), footHeightP95M: percentile(heights, 0.95),
    supportFootHeightMedianM: median(supportHeights), supportFootHeightP95M: percentile(supportHeights, 0.95),
    groundingErrorMedianM: median(errors), groundingErrorP95M: percentile(errors, 0.95),
    groundErrorMedianM: median(errors), groundErrorP95M: percentile(errors, 0.95),
  });
  return result;
}
/** 鞋底世界 Y：只接受独立 sole 数据与显式地面；没有网格/锚点证据时保持 null。 */
export function computeSoleContact(input = {}, options = {}) {
  const configuredGround = num(pick(options.groundY, input.groundY, input.ground?.y));
  const source = Array.isArray(input) ? input : pick(input.soleSamples, input.sole, input.footSamples, input.samples, []);
  const side = options.side === 'right' ? 'right' : 'left';
  const rows = (Array.isArray(source) ? source : []).map((row) => {
    const nested = isObj(row?.soles) ? row.soles[side === 'left' ? 'leftFoot' : 'rightFoot'] ?? row.soles[side] : undefined;
    const raw = Array.isArray(row?.sole) ? row.sole : pick(nested,
      row?.[`${side}Sole`], row?.[`${side}FootSole`], row?.[`${side}FootBottom`], row?.[`${side}ToeBottom`],
      row?.soleY, row?.soleBottom, row?.solePosition, row?.footBottom, row?.toeBottom,
      typeof row === 'number' ? row : undefined);
    const p = vector3(raw?.position ?? raw);
    return { at: num(row?.at), y: num(raw?.y ?? (typeof raw === 'number' ? raw : p?.y)) };
  }).filter((row) => row.at !== null && row.y !== null);
  if (configuredGround === null || rows.length === 0) {
    return { available: false, samples: rows.length, groundY: configuredGround, groundYSource: configuredGround === null ? null : 'explicit',
      clearanceMedianM: null, clearanceP95M: null, penetrationP95M: null, penetrationMaxM: null, contactSamples: null };
  }
  const clearance = rows.map((row) => row.y - configuredGround);
  const penetration = clearance.map((y) => Math.max(0, -y));
  return { available: true, samples: rows.length, groundY: configuredGround, groundYSource: 'explicit',
    clearanceMedianM: median(clearance), clearanceP95M: percentile(clearance, 0.95),
    penetrationP95M: percentile(penetration, 0.95), penetrationMaxM: Math.max(...penetration),
    contactSamples: clearance.filter((y) => Math.abs(y) <= 0.01).length };
}

/** 支撑只由高度/垂直速度判定；水平速度另分稳定/滑动，因此滑步不会被漏出接触统计。 */
export function computeFootMetrics(input = {}, options = {}) {
  const payload = isObj(input) ? input : { samples: input };
  const thresholds = normalizeThresholds({ ...payload.thresholds, ...options.thresholds, ...options });
  const source = Array.isArray(input) ? input : payload;
  const left = collectSide(source, 'leftFoot'), right = collectSide(source, 'rightFoot');
  if (pick(options.worldMatrices, payload.worldMatrices) === false) {
    for (const side of [left, right]) side.rows.forEach((row) => { row.p = null; });
  }
  const allY = [...left.rows, ...right.rows].map((row) => row.p?.y).filter((y) => y !== null);
  const configuredGround = pick(options.groundY, payload.groundY, payload.model?.groundY);
  const autoGround = configuredGround === undefined || configuredGround === 'auto' || options.autoGround === true;
  const groundY = autoGround ? percentile(allY.sort((a, b) => a - b), thresholds.groundQuantile) : num(configuredGround);
  const hasRoot = payload.rootSamples !== undefined || payload.rootPath !== undefined || payload.root !== undefined;
  const rootInput = pick(payload.rootSamples, payload.rootPath, payload.root,
    hasRoot || (Array.isArray(source) && source.some((s) => s?.position || s?.root || s?.rootPosition
      || s?.scene?.position || (s?.x !== undefined && s?.z !== undefined))) ? source : []);
  const root = computePathMetrics({ ...payload, samples: rootInput }, { ...options, maxGapMs: thresholds.maxGapMs });
  const explicitStageGround = pick(options.stageGroundY, payload.stageGroundY,
    configuredGround !== undefined && configuredGround !== 'auto' ? configuredGround : undefined);
  return { ankleBaselineY: groundY, ankleBaselineSource: groundY === null ? null : autoGround ? 'quantile' : 'explicit',
    groundY: num(explicitStageGround), groundYSource: num(explicitStageGround) === null ? null : 'explicit',
    thresholds, leftFoot: analyzeFoot(left, groundY, thresholds, root), rightFoot: analyzeFoot(right, groundY, thresholds, root), root };
}
export const estimateFootSupport = computeFootMetrics;
export const analyzeFootTrajectory = computeFootMetrics;
function safeToken(value) { return typeof value === 'string' && /^[\w:.-]{1,64}$/.test(value) ? value : null; }
function frameIntervals(payload) {
  const values = Array.isArray(payload.frameIntervalsMs) ? payload.frameIntervalsMs.map(num)
    : Array.isArray(payload.frameIntervals) ? payload.frameIntervals.map(num)
    : Array.isArray(payload.frameDts) ? payload.frameDts.map((dt) => {
      const seconds = num(dt);
      return seconds === null ? null : seconds * 1000;
    }) : [];
  const ms = values.filter((v) => v !== null && v >= 0);
  return { count: ms.length, medianMs: median(ms), p95Ms: percentile(ms, 0.95), maxMs: ms.length ? Math.max(...ms) : null };
}
/** 白名单汇总：不输出对话、query、token、音频、模型路径或原始轨迹。 */
export function summarizeLocomotion(payload = {}, options = {}) {
  const input = isObj(payload) ? payload : {};
  const stage = isObj(input.coordinates) ? input.coordinates : isObj(input.stage) ? input.stage : input;
  const context = { ...options, actorScale: scaleOf(stage.actorScale, stage.scale, options.actorScale, options.scale),
    baseX: num(pick(stage.baseX, options.baseX, 0)), seatX: num(pick(stage.seatX, stage.seatOffsetX, options.seatX, options.seatOffsetX, 0)) };
  const pathObject = isObj(input.path) ? input.path : {};
  const pathSamples = pick(input.pathSamples, input.rootSamples, Array.isArray(input.path) ? input.path : undefined,
    pathObject.samples, input.samples, []);
  const knownPoints = pick(input.knownPoints, input.targetPath, input.points, pathObject.knownPoints);
  const path = computePathMetrics({ samples: pathSamples, knownPoints }, context);
  const explicitGroundY = num(pick(input.stageGroundY, options.stageGroundY,
    input.ground?.type === 'stage' ? input.ground.y : undefined));
  const sole = {
    leftFoot: computeSoleContact({ soleSamples: input.samples, groundY: explicitGroundY }, { groundY: explicitGroundY, side: 'left' }),
    rightFoot: computeSoleContact({ soleSamples: input.samples, groundY: explicitGroundY }, { groundY: explicitGroundY, side: 'right' }),
  };
  const footInput = pick(input.footSamples, input.feetSamples, input.feet, input.samples, input);
  const feet = computeFootMetrics(footInput, { ...context,
    groundY: pick(input.ankleBaselineY, input.ankleBaseline?.y), stageGroundY: explicitGroundY,
    thresholds: input.thresholds, worldMatrices: input.capability?.worldMatrices });
  const capabilityInput = isObj(input.capability) ? input.capability : {};
  const capability = {};
  for (const side of ['leftFoot', 'rightFoot']) {
    const declared = pick(capabilityInput[side], capabilityInput[side === 'leftFoot' ? 'left' : 'right']);
    capability[side] = capabilityInput.worldMatrices === false ? false
      : feet[side].bonePresent ? true : typeof declared === 'boolean' ? declared : null;
  }
  capability.root = path.validSamples > 0 || feet.root.validSamples > 0 ? true : typeof capabilityInput.root === 'boolean' ? capabilityInput.root : null;
  if (typeof capabilityInput.worldMatrices === 'boolean') capability.worldMatrices = capabilityInput.worldMatrices;
  const modelInput = isObj(input.model) ? input.model : input;
  const model = Object.fromEntries(['heightM', 'legLengthM', 'hipHeightM'].map((key) => [key, num(modelInput[key])]));
  const rootSpeed = path.validSamples > 0 ? path : feet.root;
  feet.root = rootSpeed;
  for (const side of ['leftFoot', 'rightFoot']) Object.assign(feet[side], {
    rootSpeedMedianMps: rootSpeed.rootSpeedMedianMps, rootSpeedP95Mps: rootSpeed.rootSpeedP95Mps,
    rootMeanSpeedMps: rootSpeed.averageSpeedMps,
  });
  return {
    schema: LOCOMOTION_SCHEMA, label: safeToken(input.label), role: safeToken(input.role), slot: safeToken(input.slot),
    actor: Number.isInteger(input.actor) && input.actor >= 0 ? input.actor : null,
    modelHash: safeToken(pick(capabilityInput.modelHash, input.modelHash)),
    coordinates: { stageZScale: STAGE_Z_SCALE, baseX: context.baseX, seatX: context.seatX,
      actorScale: context.actorScale, rootSpace: 'scene-position:no-extra-scale' },
    model, capability, missing: Object.entries(capability).filter(([, v]) => v !== true).map(([key]) => key),
    declaredDurationMs: num(pick(input.durationMs, input.moveDurationMs, input.plannedDurationMs)),
    path, feet: { leftFoot: feet.leftFoot, rightFoot: feet.rightFoot }, rootSpeed: feet.root,
    groundY: feet.groundY, groundYSource: feet.groundYSource, ankleBaselineY: feet.ankleBaselineY,
    ankleBaselineSource: feet.ankleBaselineSource, sole, thresholds: feet.thresholds, frameIntervals: frameIntervals(input),
  };
}
