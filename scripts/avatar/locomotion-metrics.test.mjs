import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LOCOMOTION_SCHEMA,
  STAGE_Z_SCALE,
  stageToWorld,
  scenePositionToWorld,
  rootPositionToWorld,
  selectCommandWindow,
  knownPathDistance,
  computePathMetrics,
  computeFootMetrics,
  computeSoleContact,
  summarizeLocomotion,
} from './locomotion-metrics.mjs';
import { selectFootVertex, summarizeSupportPhase } from './locomotion-sample.mjs';

const C = 100;
const foot = (x = 0, y = 0, z = 0) => [x, y, z];

function footSamples(left, right = []) {
  const length = Math.max(left.length, right.length);
  return Array.from({ length }, (_, i) => ({
    at: i * C,
    feet: { left: left[i] ?? null, right: right[i] ?? null },
  }));
}

function movingFoot(x, y = () => 0) {
  return Array.from({ length: 11 }, (_, i) => foot(x(i), y(i), 0));
}

test('TR1.2 舞台换算保留 z=0.4 与 base/seat 偏移，不重复乘 scene.scale', () => {
  const point = stageToWorld({ x: 1, z: 2, baseX: 0.2, seatX: -0.1, actorScale: 1.5 });
  assert.ok(Math.abs(point.x - 1.1) < 1e-12);
  assert.ok(Math.abs(point.z - 0.8) < 1e-12);
  assert.equal(STAGE_Z_SCALE, 0.4);
  assert.deepEqual(stageToWorld({ x: 1, z: 2 }, { actorScale: 2, seatOffsetX: 0.1 }),
    { x: 1.1, z: 0.8 });
  assert.deepEqual(scenePositionToWorld({ scene: { position: { x: 1.2, z: 0.4 } }, actorScale: 2 }),
    { x: 1.2, z: 0.4 });
  assert.deepEqual(stageToWorld({ x: 1, z: 2, scale: 0.5 }), stageToWorld({ x: 1, z: 2, scale: 2 }));
  assert.deepEqual(stageToWorld({ x: 1, z: 2 }), { x: 1, z: 0.8 });
  assert.equal(stageToWorld({ x: NaN, z: 2, scale: 1 }), null);
  assert.equal(stageToWorld(null, { actorScale: 1 }), null);
  assert.equal(stageToWorld({ x: 1, z: 2, scale: 1, seatX: Infinity }), null);
});

test('运行时根 scene.position 与脚骨同为世界坐标，混合输入不压缩、不乘 scale', () => {
  assert.deepEqual(rootPositionToWorld({ scene: { position: { x: 1.2, y: 0.3, z: 0.4 } } }),
    { x: 1.2, y: 0.3, z: 0.4 });
  const path = computePathMetrics([
    { at: 0, scene: { position: { x: -0.19, y: 0.8, z: 0 } }, scale: 0.38 },
    { at: 100, scene: { position: { x: 0.81, y: 0.8, z: 0.4 } }, scale: 0.38 },
  ]);
  assert.ok(Math.abs(path.distanceM - Math.hypot(1, 0.4)) < 1e-12);
  const payload = {
    coordinates: { actorScale: 0.38 },
    pathSamples: [
      { at: 0, scene: { position: { x: 0, y: 0.8, z: 0 } } },
      { at: 100, scene: { position: { x: 1, y: 0.8, z: 0.4 } } },
    ],
    footSamples: footSamples([foot(0, 0, 0)], [foot(0, 0, 0)]),
  };
  const report = summarizeLocomotion(payload);
  assert.ok(Math.abs(report.path.distanceM - Math.hypot(1, 0.4)) < 1e-12);
  assert.equal(report.coordinates.rootSpace, 'scene-position:no-extra-scale');
});

test('指令窗口排除前后静置，保留起终点且不重复采样点', () => {
  const samples = Array.from({ length: 7 }, (_, i) => ({ at: i * 100, x: i }));
  const selected = selectCommandWindow(samples, 200, 400);
  assert.deepEqual(selected.map((s) => s.at), [200, 300, 400]);
  assert.deepEqual(selectCommandWindow(samples, 250, 350).map((s) => s.at), [200, 300, 400]);
  assert.equal(selectCommandWindow(samples, 400, 200).length, 0);
  assert.equal(selectCommandWindow([], 0, 100).length, 0);
});

test('已知 A→B 距离使用压缩后的 z，不沿舞台原始坐标或 scene.scale 测距', () => {
  const distance = knownPathDistance([
    { x: 0, z: 0, scale: 2 }, { x: 1, z: 2, scale: 2 },
  ]);
  assert.ok(Math.abs(distance - Math.hypot(1, 0.8)) < 1e-12);
  assert.equal(knownPathDistance([{ x: 0, z: 0, scale: 1 }, { x: 1, z: NaN, scale: 1 }]), null);
  assert.equal(knownPathDistance([{ x: 0, z: 0, scale: 1 }]), null);
});

test('TR1.1/1.2 实际路径输出距离、实际时长、平均/根速度与目标距离', () => {
  const samples = Array.from({ length: 11 }, (_, i) => ({ at: i * C, x: i * 0.1, z: 0, scale: 1 }));
  const report = computePathMetrics({
    samples, knownPoints: [{ x: 0, z: 0 }, { x: 1, z: 0 }],
  }, { actorScale: 1 });
  assert.equal(report.validSamples, 11);
  assert.equal(report.durationMs, 1000);
  assert.ok(Math.abs(report.distanceM - 1) < 1e-12);
  assert.ok(Math.abs(report.averageSpeedMps - 1) < 1e-12);
  assert.ok(Math.abs(report.rootSpeedMedianMps - 1) < 1e-12);
  assert.ok(Math.abs(report.rootSpeedP95Mps - 1) < 1e-12);
  assert.ok(Math.abs(report.targetDistanceM - 1) < 1e-12);

  const zReport = computePathMetrics([
    { at: 0, x: 0, z: 0, scale: 2 }, { at: 100, x: 0, z: 1, scale: 2 },
  ]);
  assert.ok(Math.abs(zReport.distanceM - 0.4) < 1e-12);
  const worldRoot = computePathMetrics([
    { at: 0, position: [0, 0, 0] }, { at: 100, position: [1, 0, 0] },
  ]);
  assert.ok(Math.abs(worldRoot.distanceM - 1) < 1e-12);
});

test('静止脚是支撑相且滑移为 0，脚高与接地误差为 0', () => {
  const samples = footSamples(movingFoot(() => 0), movingFoot(() => 0));
  const report = computeFootMetrics(samples);
  for (const side of ['leftFoot', 'rightFoot']) {
    const foot = report[side];
    assert.equal(foot.bonePresent, true);
    assert.equal(foot.supportSamples, 11);
    assert.equal(foot.supportRatio, 1);
    assert.equal(foot.slippingSupportSamples, 0);
    assert.equal(foot.slipSpeedMedianMps, 0);
    assert.equal(foot.slipSpeedP95Mps, 0);
    assert.equal(foot.slipDistanceM, 0);
    assert.equal(foot.footHeightMedianM, 0);
    assert.equal(foot.groundingErrorMedianM, 0);
  }
});

test('平移滑行仍属于接地候选支撑，但产生非零水平滑移', () => {
  const samples = footSamples(movingFoot((i) => i * 0.1));
  const report = computeFootMetrics(samples);
  const left = report.leftFoot;
  assert.equal(left.supportSamples, 11);
  assert.equal(left.slippingSupportSamples, 10);
  assert.ok(left.slipSpeedMedianMps > 0.99 && left.slipSpeedMedianMps < 1.01);
  assert.ok(left.slipSpeedP95Mps > 0.99);
  assert.ok(Math.abs(left.slipDistanceM - 1) < 1e-12);
  assert.equal(left.footHeightMedianM, 0);
});

test('正常抬脚的高度与垂直速度使其不计入支撑相', () => {
  const trajectory = [foot(0, 0), foot(0, 0), foot(0, 0.3), foot(0, 0.3), foot(0, 0), foot(0, 0)];
  const report = computeFootMetrics(footSamples(trajectory));
  const left = report.leftFoot;
  assert.equal(left.validSamples, 6);
  // 第 0、1 帧静止接地；落地帧因垂直速度过大也不算支撑。
  assert.equal(left.supportSamples, 3);
  assert.equal(left.supportFootHeightP95M, 0);
  assert.ok(left.footHeightP95M >= 0.3);
  assert.equal(left.supportDurationMs, 100);

  const liftedWorld = computeFootMetrics(footSamples([
    foot(0, 10), foot(0, 10), foot(0, 10.3), foot(0, 10.3), foot(0, 10), foot(0, 10),
  ]));
  assert.equal(liftedWorld.ankleBaselineY, 10);
  assert.equal(liftedWorld.groundY, null);
  assert.equal(liftedWorld.leftFoot.supportSamples, 3);
  assert.ok(liftedWorld.leftFoot.footHeightP95M >= 0.3);
});

test('缺脚骨、null 坐标和 NaN 不伪造 0；对应统计与根速度均为 null', () => {
  const missing = computeFootMetrics([{ at: 0, feet: {} }, { at: 100, feet: {} }]);
  assert.equal(missing.leftFoot.bonePresent, false);
  assert.equal(missing.rightFoot.bonePresent, false);
  assert.equal(missing.leftFoot.supportSamples, null);
  assert.equal(missing.leftFoot.slipSpeedMedianMps, null);
  assert.equal(missing.leftFoot.footHeightP95M, null);
  assert.equal(missing.leftFoot.groundingErrorMedianM, null);
  assert.equal(missing.leftFoot.rootSpeedMedianMps, null);

  const invalid = computeFootMetrics([
    { at: 0, leftFoot: null, rightFoot: [0, 0, 0] },
    { at: 100, leftFoot: [NaN, 0, 0], rightFoot: null },
  ]);
  assert.equal(invalid.leftFoot.bonePresent, true);
  assert.equal(invalid.leftFoot.available, false);
  assert.equal(invalid.leftFoot.supportSamples, null);
  assert.equal(invalid.rightFoot.validSamples, 1);
  assert.equal(invalid.rightFoot.slipSpeedMedianMps, null);

  const badTime = computePathMetrics([
    { at: 0, x: 0, z: 0, scale: 1 }, { at: NaN, x: 1, z: 0, scale: 1 },
    { at: 100, x: 2, z: 0, scale: 1 },
  ]);
  assert.equal(badTime.invalidTimestamps, 1);
  assert.equal(badTime.distanceM, null);
  assert.equal(badTime.averageSpeedMps, null);
  const badFootTime = computeFootMetrics([{ at: NaN, leftFoot: [0, 0, 0] }]);
  assert.equal(badFootTime.leftFoot.supportSamples, null);
});

test('重复时间戳和 dt=0 安全，不产生 Infinity/NaN 或假距离', () => {
  const path = computePathMetrics([
    { at: 0, x: 0, z: 0, scale: 1 },
    { at: 0, x: 5, z: 0, scale: 1 },
    { at: 100, x: 5, z: 0, scale: 1 },
  ]);
  assert.equal(path.duplicateTimestamps, 1);
  // 重复时间戳丢弃前者；后续 dt=100 的重合点速度为 0，不把 x=5 当成位移。
  assert.equal(path.distanceM, 0);
  assert.equal(path.rootSpeedMaxMps, 0);
  assert.ok(Number.isFinite(path.durationMs));

  const feet = computeFootMetrics([
    { at: 0, leftFoot: foot(0) },
    { at: 0, leftFoot: foot(1) },
  ]);
  assert.equal(feet.leftFoot.supportSamples, 2);
  assert.equal(feet.leftFoot.slipSpeedMedianMps, null);
  assert.equal(feet.leftFoot.slipDistanceM, null);
});

test('大间隔 >250ms 截断轨迹，不跨缺口累计距离或计算平均速度', () => {
  const report = computePathMetrics([
    { at: 0, x: 0, z: 0, scale: 1 },
    { at: 100, x: 0.1, z: 0, scale: 1 },
    { at: 400, x: 10, z: 0, scale: 1 },
    { at: 500, x: 10.1, z: 0, scale: 1 },
  ]);
  assert.equal(report.gapCount, 1);
  assert.equal(report.segmentCount, 2);
  assert.ok(Math.abs(report.distanceM - 0.2) < 1e-12);
  assert.equal(report.averageSpeedMps, null);
  assert.ok(Math.abs(report.activeAverageSpeedMps - 1) < 1e-12);
  assert.equal(report.netDisplacementM, null);
  assert.ok(Math.abs(report.rootSpeedP95Mps - 1) < 1e-12);
});

test('路径 NaN/非法点切断前后段，所有输出可 JSON 序列化', () => {
  const report = computePathMetrics([
    { at: 0, x: 0, z: 0, scale: 1 },
    { at: 100, x: 0.1, z: 0, scale: 1 },
    { at: 200, x: NaN, z: 0, scale: 1 },
    { at: 300, x: 0.2, z: 0, scale: 1 },
    { at: 400, x: 0.3, z: 0, scale: 1 },
  ]);
  assert.equal(report.invalidSamples, 1);
  assert.ok(Math.abs(report.distanceM - 0.2) < 1e-12);
  assert.equal(report.averageSpeedMps, null);
  assert.doesNotThrow(() => JSON.stringify(report));
});

test('相同输入与参数两次汇总完全一致，不受随机数或当前时间影响', () => {
  const payload = {
    label: 'baseline', actor: 0, durationMs: 1200,
    coordinates: { actorScale: 1.7, baseX: 0.2, seatX: -1.2 },
    model: { heightM: 1.62, legLengthM: 0.78 },
    capability: { modelHash: 'abcd1234', worldMatrices: true },
    knownPoints: [{ x: 0, z: 0 }, { x: 1, z: 0.5 }],
    pathSamples: Array.from({ length: 6 }, (_, i) => ({ at: i * 100, x: i * 0.05, z: i * 0.02 })),
    footSamples: footSamples(movingFoot((i) => i * 0.05)),
    frameDts: Array(5).fill(1 / 60),
  };
  const first = summarizeLocomotion(payload);
  const second = summarizeLocomotion(structuredClone(payload));
  assert.deepEqual(first, second);
  assert.equal(JSON.stringify(first), JSON.stringify(second));
  assert.equal(first.coordinates.actorScale, 1.7);
  assert.ok(first.path.distanceM > 0);
  assert.equal(first.frameIntervals.count, 5);
  assert.ok(Math.abs(first.frameIntervals.medianMs - 1000 / 60) < 1e-9);
  const pageIntervals = summarizeLocomotion({ pathSamples: payload.pathSamples, frameIntervals: [4, 8, 12] });
  assert.deepEqual(pageIntervals.frameIntervals, { count: 3, medianMs: 8, p95Ms: 8, maxMs: 12 });
});

test('summarizeLocomotion 使用冻结 schema、缺失能力 null，且不泄露正文/query/token/本地路径', () => {
  const secret = 'SECRET-QUERY-TOKEN';
  const payload = {
    label: `?token=${secret}`, role: 'pet',
    text: `对话正文 ${secret}`, query: `meeting=${secret}`,
    messages: [{ content: secret }], audio: secret, token: secret,
    modelPath: `C:\\Users\\aa707\\${secret}.vrm`,
    capability: { leftFoot: false, rightFoot: false },
    model: { heightM: 1.7, localPath: `/home/aa707/${secret}` },
    pathSamples: [], footSamples: [],
  };
  const report = summarizeLocomotion(payload);
  const json = JSON.stringify(report);
  assert.equal(report.schema, '7.5-locomotion-metrics-v2');
  assert.equal(report.schema, LOCOMOTION_SCHEMA);
  assert.equal(report.label, null);
  assert.equal(report.capability.leftFoot, false);
  assert.equal(report.capability.rightFoot, false);
  assert.equal(report.capability.root, null);
  assert.equal(report.path.durationMs, null);
  assert.equal(report.feet.leftFoot.supportSamples, null);
  assert.equal(json.includes(secret), false);
  assert.equal(json.includes('aa707'), false);
  assert.equal(json.includes('对话正文'), false);
  for (const key of ['text', 'query', 'messages', 'audio', 'token', 'modelPath']) {
    assert.equal(Object.hasOwn(report, key), false);
  }
});

test('朝向使用最短角差，跨大间隔不累计；世界矩阵缺失时足部统计为 null', () => {
  const path = computePathMetrics([
    { at: 0, x: 0, z: 0, scale: 1, yaw: Math.PI - 0.1 },
    { at: 100, x: 0, z: 0, scale: 1, yaw: -Math.PI + 0.1 },
    { at: 500, x: 1, z: 0, scale: 1, yaw: 1 },
  ]);
  assert.ok(Math.abs(path.orientation.yawChangeRad - 0.2) < 1e-12);
  assert.ok(Math.abs(path.orientation.yawMaxStepRad - 0.2) < 1e-12);
  assert.ok(Math.abs(path.orientation.startYawRad - (Math.PI - 0.1)) < 1e-12);
  assert.equal(path.orientation.endYawRad, 1);

  const samples = footSamples(movingFoot((i) => i * 0.1));
  const noMatrix = computeFootMetrics(samples, { worldMatrices: false });
  assert.equal(noMatrix.leftFoot.supportSamples, null);
  assert.equal(noMatrix.leftFoot.slipSpeedP95Mps, null);
  const report = summarizeLocomotion({ samples, capability: { worldMatrices: false } });
  assert.equal(report.capability.leftFoot, false);
  assert.equal(report.feet.leftFoot.supportSamples, null);
});

test('鞋底接触：无独立鞋底或显式地面时为 null，不用踝骨分位替代', () => {
  const missing = computeSoleContact({ samples: [{ at: 0, leftFoot: [0, 0.15, 0] }] });
  assert.equal(missing.available, false);
  assert.equal(missing.penetrationP95M, null);
  const noGround = computeSoleContact({ samples: [{ at: 0, leftSole: 0.02 }] }, { side: 'left' });
  assert.equal(noGround.available, false);
  assert.equal(noGround.groundYSource, null);
});

test('鞋底接触：按显式世界地面计算左右间隙与穿透，缺失侧不伪造 0', () => {
  const samples = Array.from({ length: 20 }, (_, i) => ({
    at: i * 100,
    soles: {
      left: { y: i === 17 || i === 18 ? -0.04 : i === 19 ? -0.02 : 0 },
      right: i === 19 ? null : { y: i === 16 ? -0.02 : i >= 17 ? 0.03 : 0 },
    },
  }));
  const left = computeSoleContact({ samples }, { side: 'left', groundY: 0 });
  const right = computeSoleContact({ samples }, { side: 'right', groundY: 0 });
  assert.equal(left.available, true);
  assert.equal(left.groundYSource, 'explicit');
  assert.equal(left.samples, 20);
  assert.equal(left.penetrationP95M, 0.04);
  assert.equal(left.penetrationMaxM, 0.04);
  assert.equal(right.samples, 19);
  assert.equal(right.penetrationMaxM, 0.02);
  assert.equal(right.clearanceP95M, 0.03);
});

test('汇总 schema v2 输出独立 sole 分组，旧踝基线来源仍明确', () => {
  const report = summarizeLocomotion({
    samples: [{ at: 0, leftFoot: [0, 0.15, 0], rightFoot: [0, 0.15, 0], leftSole: 0, rightSole: 0 }],
    ankleBaselineY: 0,
    stageGroundY: 0,
  });
  assert.equal(report.schema, '7.5-locomotion-metrics-v2');
  assert.equal(report.groundYSource, 'explicit');
  assert.equal(report.ankleBaselineSource, 'explicit');
  assert.equal(report.sole.leftFoot.penetrationMaxM, 0);
  assert.equal(report.sole.rightFoot.available, true);
});

test('鞋底顶点筛选：缺失 foot 索引时不得匹配 -1 或其他骨，只收命中的 toes', () => {
  const indices = { data: [3, 0, 0, 0, 6, 0, 0, 0, 17, 0, 0, 0], getComponent(i, k) { return this.data[i * 4 + k]; } };
  const weights = { getComponent: () => 1 };
  assert.deepEqual(selectFootVertex(indices, weights, 3, -1, 3), [0]);
  assert.deepEqual(selectFootVertex(indices, weights, 3, -1, 6), [1]);
  assert.deepEqual(selectFootVertex(indices, weights, 3, -1, -1), []);
  assert.deepEqual(selectFootVertex(indices, weights, 3, 17, -1), [2]);
});

test('采样器支撑相汇总保留 all/moving 与左右侧；缺显式地面时不伪造可用结果', () => {
  const samples = Array.from({ length: 40 }, (_, i) => ({
    at: i * C, clipTime: i / 30, scene: { position: [0, 0, 0] },
    leftFoot: [0, 0.06, 0], rightFoot: [0, 0.06, 0], soles: { left: 0, right: 0 },
    contacts: { left: { mesh: 'm', vertex: 3, p: [0, 0, 0] },
      right: { mesh: 'm', vertex: 4, p: [0, 0, 0] } },
  }));
  const missing = summarizeSupportPhase(samples);
  assert.equal(missing.groundY, null);
  assert.equal(missing.all.left.available, false);
  assert.equal(missing.moving.right.reason, 'ground_required');
  const report = summarizeSupportPhase(samples, { groundY: 0 });
  assert.equal(report.all.left.supportPairs, 39);
  assert.equal(report.all.right.supportPairs, 39);
  assert.equal(report.all.left.contact.supportPairs, 39);
  assert.equal(report.all.left.contact.world.p95Mps, 0);
  assert.equal(report.moving.left.supportPairs, 0);
  assert.equal(report.moving.left.rejected.rootStationary, 39);
  assert.equal(report.all.left.slipSpace, 'world');
});

test('自定义接地/速度阈值生效，非法阈值被有界夹紧', () => {
  const samples = footSamples(movingFoot(() => 0), movingFoot(() => 0, () => 0.1));
  const strict = computeFootMetrics(samples, { contactHeightM: 0.05, maxVerticalSpeedMps: 0.01 });
  assert.equal(strict.leftFoot.supportSamples, 11);
  assert.equal(strict.rightFoot.supportSamples, 0);
  const clamped = computeFootMetrics([], { contactHeightM: 999, maxGapMs: 99999 });
  assert.equal(clamped.thresholds.contactHeightM, 0.5);
  assert.equal(clamped.thresholds.maxGapMs, 250);
});
