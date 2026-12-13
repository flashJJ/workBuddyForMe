/**
 * v7.5 支撑相滑移：鞋底接触 + 世界坐标 + 动画帧去重。
 * 无依赖、无随机数；缺少鞋底/显式地面时不伪造 0。
 */
const num = (value) => typeof value === 'number' && Number.isFinite(value) ? value : null;
const isObj = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

export const SUPPORT_SCHEMA = '7.5-support-phase-v2';
export const DEFAULT_SUPPORT_OPTIONS = Object.freeze({
  soleClearanceMaxM: 0.025,
  verticalSpeedMaxMps: 0.12,
  maxGapMs: 250,
  rootMotionMinMps: 0.05,
});

function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))];
}
function vector(value) {
  if (Array.isArray(value)) {
    const x = num(value[0]), y = num(value[1]), z = num(value[2]);
    return x === null || y === null || z === null ? null : { x, y, z };
  }
  if (!isObj(value)) return null;
  const raw = value.position ?? value.worldPosition ?? value.p ?? value;
  if (Array.isArray(raw)) return vector(raw);
  const x = num(raw.x), y = num(raw.y), z = num(raw.z);
  return x === null || y === null || z === null ? null : { x, y, z };
}
function soleY(row, side) {
  const raw = row?.soles?.[side] ?? row?.[`${side}Sole`] ?? row?.[`${side}FootSole`];
  if (typeof raw === 'number') return num(raw);
  return num(raw?.y ?? raw?.position?.[1]);
}
function footPoint(row, side) {
  return vector(row?.[`${side}Foot`] ?? row?.feet?.[side] ?? row?.bones?.[`${side}Foot`]);
}
function rootPoint(row) {
  return vector(row?.scene?.position ?? row?.root ?? row?.rootPosition);
}
function yawOfRow(row) {
  const raw = row?.yaw ?? row?.scene?.rotation?.y ?? row?.root?.rotation?.y;
  return num(raw);
}
function localVelocity(velocity, yaw) {
  if (!velocity) return null;
  // Three.js Matrix4.makeRotationY：world.x=c*x+s*z，world.z=-s*x+c*z。
  const c = Math.cos(yaw), s = Math.sin(yaw);
  return { x: c * velocity.x - s * velocity.z, z: s * velocity.x + c * velocity.z };
}
function toePoint(row, side) {
  return vector(row?.[`${side}Toes`] ?? row?.toes?.[side] ?? row?.bones?.[`${side}Toes`]);
}
function contactPoint(row, side) {
  const raw = row?.contacts?.[side] ?? row?.[`${side}Contact`] ?? row?.soles?.[side]?.contact;
  if (!isObj(raw)) return null;
  const p = vector(raw);
  const mesh = raw.meshUuid ?? raw.mesh?.uuid ?? raw.mesh ?? null;
  const vertex = num(raw.vertex ?? raw.vertexIndex);
  return p && mesh !== null && vertex !== null ? { p, key: `${String(mesh)}:${vertex}`, mesh: String(mesh), vertex } : null;
}

/** 同一 clipTime 的重复 rAF 帧保留最后一次，并识别循环回绕；不跨回绕计算速度。 */
export function dedupeAnimationFrames(samples) {
  const sorted = samples.map((row, index) => ({ row, index, at: num(row?.at), simTime: num(row?.simTime) }))
    .filter((entry) => entry.at !== null)
    .sort((a, b) => a.at - b.at || a.index - b.index);
  const byFrame = new Map();
  let inferredCycle = 0;
  let previousTime = null;
  let duplicates = 0;
  for (const entry of sorted) {
    const clipTime = num(entry.row.clipTime);
    const hasExplicitCycle = Number.isInteger(entry.row.cycle);
    if (!hasExplicitCycle && clipTime !== null && previousTime !== null && previousTime - clipTime > 0.02) inferredCycle += 1;
    if (clipTime !== null) previousTime = clipTime;
    const cycle = hasExplicitCycle ? entry.row.cycle : inferredCycle;
    // simTime 标识控制器更新代际：clip 暂停时 root 仍可能移动，不能只按 clipTime 合并。
    const key = entry.simTime !== null ? `sim:${entry.simTime.toFixed(6)}`
      : clipTime === null ? `at:${entry.at}:${entry.index}` : `clip:${cycle}:${clipTime.toFixed(6)}`;
    if (byFrame.has(key)) duplicates += 1;
    byFrame.set(key, { ...entry, cycle, clipTime, key });
  }
  return { frames: [...byFrame.values()], duplicates, inputSamples: samples.length };
}

function pairSamples(frames, options) {
  const pairs = [];
  const rejected = { gaps: 0, wraps: 0, vertical: 0, missing: 0, sole: 0, rootStationary: 0 };
  for (let i = 1; i < frames.length; i += 1) {
    const a = frames[i - 1], b = frames[i];
    const wallDt = (b.at - a.at) / 1000;
    const dt = a.simTime !== null && b.simTime !== null && b.simTime > a.simTime
      ? b.simTime - a.simTime : wallDt;
    if (!(dt > 0.001) || dt > options.maxGapMs / 1000 ||
      !(wallDt > 0.001) || wallDt > options.maxGapMs / 1000) {
      rejected.gaps += 1; continue;
    }
    if (a.cycle !== b.cycle || (a.clipTime !== null && b.clipTime !== null && b.clipTime < a.clipTime)) {
      rejected.wraps += 1; continue;
    }
    const pointA = footPoint(a.row, options.side), pointB = footPoint(b.row, options.side);
    const soleA = soleY(a.row, options.side), soleB = soleY(b.row, options.side);
    if (!pointA || !pointB || soleA === null || soleB === null) { rejected.missing += 1; continue; }
    if (Math.max(soleA, soleB) - options.groundY > options.soleClearanceMaxM) { rejected.sole += 1; continue; }
    const verticalSpeed = (pointB.y - pointA.y) / dt;
    if (Math.abs(verticalSpeed) > options.verticalSpeedMaxMps) { rejected.vertical += 1; continue; }
    const rootA = rootPoint(a.row), rootB = rootPoint(b.row);
    const rootVelocity = rootA && rootB
      ? { x: (rootB.x - rootA.x) / dt, z: (rootB.z - rootA.z) / dt } : null;
    if (options.requireRootMotion && (!rootVelocity ||
      Math.hypot(rootVelocity.x, rootVelocity.z) < options.rootMotionMinMps)) {
      rejected.rootStationary += 1;
      continue;
    }
    const worldVelocity = { x: (pointB.x - pointA.x) / dt, z: (pointB.z - pointA.z) / dt };
    const contactA = contactPoint(a.row, options.side), contactB = contactPoint(b.row, options.side);
    const contactStatus = !contactA || !contactB ? 'missing' : contactA.key === contactB.key ? 'same' : 'switch';
    const contactVelocity = contactStatus === 'same'
      ? { x: (contactB.p.x - contactA.p.x) / dt, z: (contactB.p.z - contactA.p.z) / dt } : null;
    const toeA = toePoint(a.row, options.side), toeB = toePoint(b.row, options.side);
    const toeVelocity = toeA && toeB
      ? { x: (toeB.x - toeA.x) / dt, z: (toeB.z - toeA.z) / dt } : null;
    const yaw = yawOfRow(b.row) ?? yawOfRow(a.row) ?? 0;
    const rootRelativeVelocity = rootVelocity ? { x: worldVelocity.x - rootVelocity.x, z: worldVelocity.z - rootVelocity.z } : null;
    const contactRelativeVelocity = contactVelocity && rootVelocity ? {
      x: contactVelocity.x - rootVelocity.x, z: contactVelocity.z - rootVelocity.z } : null;
    const toeRelativeVelocity = toeVelocity && rootVelocity ? {
      x: toeVelocity.x - rootVelocity.x, z: toeVelocity.z - rootVelocity.z } : null;
    pairs.push({ at: b.at, dt, cycle: b.cycle, clipTime: b.clipTime, yaw, worldVelocity, rootVelocity,
      rootRelativeVelocity, contactStatus, contactKey: contactB?.key ?? null, contactVelocity,
      contactRelativeVelocity, toeVelocity, toeRelativeVelocity,
      verticalSpeed, soleY: soleB });
  }
  return { pairs, rejected };
}

function zeroTiny(value) { return Math.abs(value) < 1e-10 ? 0 : value; }
function speedStats(pairs, select) {
  const values = pairs.map(select).filter((velocity) => velocity && Number.isFinite(velocity.x))
    .map((velocity) => Math.hypot(zeroTiny(velocity.x), zeroTiny(velocity.z)));
  return { samples: values.length, p50Mps: percentile(values, 0.5), p95Mps: percentile(values, 0.95),
    maxMps: values.length ? Math.max(...values) : null };
}
function clusters(pairs) {
  const result = [];
  for (const pair of pairs) {
    const last = result.at(-1);
    if (!last || pair.at - last.endAt > 120) result.push({ startAt: pair.at, endAt: pair.at, pairs: 1 });
    else { last.endAt = pair.at; last.pairs += 1; }
  }
  return result;
}
function normalizeOptions(options) {
  const groundY = num(options.groundY);
  return { ...DEFAULT_SUPPORT_OPTIONS, ...options, groundY,
    soleClearanceMaxM: Math.max(0.005, num(options.soleClearanceMaxM) ?? DEFAULT_SUPPORT_OPTIONS.soleClearanceMaxM),
    verticalSpeedMaxMps: Math.max(0.01, num(options.verticalSpeedMaxMps) ?? DEFAULT_SUPPORT_OPTIONS.verticalSpeedMaxMps),
    maxGapMs: Math.min(250, Math.max(1, num(options.maxGapMs) ?? DEFAULT_SUPPORT_OPTIONS.maxGapMs)) };
}

/**
 * expectedRootVelocity 是给静止舞台上的原地 clip 叠加的模拟 root 速度（同 world 坐标方向）。
 * matched = rootRelative + expected；真实舞台采样的 slip 始终是 world，不能用 rootRelative 代替。
 */
export function analyzeSupportPhase(samples, options = {}) {
  const settings = normalizeOptions(options);
  const side = settings.side === 'right' ? 'right' : 'left';
  if (settings.groundY === null) return { schema: SUPPORT_SCHEMA, available: false, side, reason: 'ground_required', sides: {} };
  const deduped = dedupeAnimationFrames(Array.isArray(samples) ? samples : []);
  const { pairs, rejected } = pairSamples(deduped.frames, { ...settings, side });
  const expected = isObj(settings.expectedRootVelocity)
    ? { x: num(settings.expectedRootVelocity.x) ?? 0, z: num(settings.expectedRootVelocity.z) ?? 0 } : null;
  const matchedVelocity = (relative, yaw) => relative
    ? localVelocity({ x: relative.x + expected.x, z: relative.z + expected.z }, yaw) : null;
  const matched = expected ? pairs.map((pair) => ({ ...pair,
    matchedVelocity: matchedVelocity(pair.rootRelativeVelocity, pair.yaw),
    contactMatchedVelocity: matchedVelocity(pair.contactRelativeVelocity, pair.yaw),
    toeMatchedVelocity: matchedVelocity(pair.toeRelativeVelocity, pair.yaw) })) : [];
  const contactPairs = pairs.filter((pair) => pair.contactStatus === 'same');
  const contactMatched = matched.filter((pair) => pair.contactStatus === 'same');
  const toePairs = pairs.filter((pair) => pair.toeVelocity);
  const toeMatched = matched.filter((pair) => pair.toeMatchedVelocity);
  const result = {
    schema: SUPPORT_SCHEMA, available: true, side, groundY: settings.groundY,
    inputSamples: deduped.inputSamples, uniqueFrames: deduped.frames.length,
    duplicateSamplesRemoved: deduped.duplicates,
    timeSource: deduped.frames.some((frame) => frame.simTime !== null)
      ? deduped.frames.every((frame) => frame.simTime !== null) ? 'controller-clock' : 'mixed'
      : 'wall-at',
    rejected,
    soleClearanceMaxM: settings.soleClearanceMaxM, verticalSpeedMaxMps: settings.verticalSpeedMaxMps,
    expectedRootVelocity: expected, velocitySpace: { world: 'world-xz',
      relative: 'world-xz', expected: 'world-xz', matched: 'actor-local-xz' },
    supportPairs: pairs.length, enoughSamples: pairs.length >= 30,
    clusters: clusters(pairs),
    world: speedStats(pairs, (pair) => pair.worldVelocity),
    rootRelative: speedStats(pairs, (pair) => pair.rootRelativeVelocity),
    root: speedStats(pairs, (pair) => pair.rootVelocity),
    matched: expected ? speedStats(matched, (pair) => pair.matchedVelocity) : null,
    contact: {
      available: contactPairs.length > 0, metricSpace: 'same-mesh-vertex-world',
      supportPairs: contactPairs.length, enoughSamples: contactPairs.length >= 30,
      switchedPairs: pairs.filter((pair) => pair.contactStatus === 'switch').length,
      missingPairs: pairs.filter((pair) => pair.contactStatus === 'missing').length,
      world: speedStats(contactPairs, (pair) => pair.contactVelocity),
      rootRelative: speedStats(contactPairs, (pair) => pair.contactRelativeVelocity),
      matched: expected ? speedStats(contactMatched, (pair) => pair.contactMatchedVelocity) : null,
      clusters: clusters(contactPairs),
    },
    toeAnchor: {
      available: toePairs.length > 0, metricSpace: 'normalized-toe-bone-world',
      supportPairs: toePairs.length, enoughSamples: toePairs.length >= 30,
      world: speedStats(toePairs, (pair) => pair.toeVelocity),
      rootRelative: speedStats(toePairs, (pair) => pair.toeRelativeVelocity),
      matched: expected ? speedStats(toeMatched, (pair) => pair.toeMatchedVelocity) : null,
    },
  };
  result.slip = result.world;
  result.slipSpace = 'world';
  result.requireRootMotion = settings.requireRootMotion === true;
  result.rootMotionMinMps = settings.rootMotionMinMps;
  return result;
}

/** 建议叠加到静止舞台 clip 的模拟 root 速度：默认 −ankle 相对中位数；contact 用同顶点对。 */
export function suggestRootVelocity(samples, options = {}) {
  const settings = normalizeOptions(options);
  if (settings.groundY === null) return null;
  const { frames } = dedupeAnimationFrames(Array.isArray(samples) ? samples : []);
  const { pairs } = pairSamples(frames, { ...settings, side: settings.side === 'right' ? 'right' : 'left' });
  const selected = settings.basis === 'contact'
    ? pairs.filter((pair) => pair.contactStatus === 'same' && pair.contactRelativeVelocity)
    : pairs.filter((pair) => pair.rootRelativeVelocity);
  const velocity = (pair) => settings.basis === 'contact' ? pair.contactRelativeVelocity : pair.rootRelativeVelocity;
  const xs = selected.map((pair) => velocity(pair).x).sort((a, b) => a - b);
  const zs = selected.map((pair) => velocity(pair).z).sort((a, b) => a - b);
  const basis = settings.basis === 'contact' ? 'negative-contact-relative-median' : 'negative-root-relative-median';
  if (!selected.length) return { pairs: 0, x: null, z: null, basis };
  return { pairs: selected.length, x: -percentile(xs, 0.5), z: -percentile(zs, 0.5), basis };
}
