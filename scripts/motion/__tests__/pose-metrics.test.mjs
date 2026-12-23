import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  angleBetweenVectors,
  computeJointMetrics,
  computePalmOpposition,
  distanceBetweenPoints,
  palmNormalFromPoints,
  sampleClipMetrics,
  sampleTimes,
} from '../analysis/pose-metrics.mjs';
import { loadVrmModel, loadVrmaClip } from '../analysis/vrm-headless.mjs';
import { buildVrmaFromMotion } from '../procedural-to-vrma.mjs';
import { toGlb } from '../bvh-to-vrma.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');
const VRM0 = path.join(ROOT, 'apps/web/public/vrm/models/xuetuan.vrm');
const VRM1 = path.join(ROOT, 'apps/web/scripts/fixtures/vrm/VRM1_Constraint_Twist_Sample.vrm');
const PILOT_WAVE = path.resolve(HERE, '../pilots/pilot-wave.json');

function makeNode(x, y, z) {
  const elements = new Array(16).fill(0);
  elements[0] = 1;
  elements[5] = 1;
  elements[10] = 1;
  elements[15] = 1;
  elements[12] = x;
  elements[13] = y;
  elements[14] = z;
  return { matrixWorld: { elements }, updateWorldMatrix() {} };
}

function makeFakeVrm(overrides = {}) {
  const nodes = {
    hips: makeNode(0, 0.9, 0),
    spine: makeNode(0, 1.0, 0),
    chest: makeNode(0, 1.15, 0),
    neck: makeNode(0, 1.3, 0),
    head: makeNode(0, 1.42, 0),
    leftUpperArm: makeNode(0.2, 1.3, 0),
    leftLowerArm: makeNode(0.2, 1.0, 0),
    leftHand: makeNode(0.2, 0.7, 0),
    rightUpperArm: makeNode(-0.2, 1.3, 0),
    rightLowerArm: makeNode(-0.5, 1.3, 0),
    rightHand: makeNode(-0.5, 1.0, 0),
    rightMiddleProximal: makeNode(-0.5, 0.92, 0),
    rightIndexProximal: makeNode(-0.53, 0.92, 0),
    rightLittleProximal: makeNode(-0.47, 0.92, 0),
    leftUpperLeg: makeNode(0.09, 0.85, 0),
    leftLowerLeg: makeNode(0.09, 0.45, 0),
    leftFoot: makeNode(0.09, 0.45, 0.2),
    rightUpperLeg: makeNode(-0.09, 0.85, 0),
    rightLowerLeg: makeNode(-0.09, 0.45, 0),
    rightFoot: makeNode(-0.09, 0.05, 0),
    ...overrides,
  };
  return { humanoid: { getNormalizedBoneNode: (name) => nodes[name] ?? null } };
}

test('angleBetweenVectors 处理平行/垂直/反向与零向量', () => {
  assert.equal(angleBetweenVectors({ x: 1, y: 0, z: 0 }, { x: 2, y: 0, z: 0 }), 0);
  assert.ok(Math.abs(angleBetweenVectors({ x: 1, y: 0, z: 0 }, { x: 0, y: 3, z: 0 }) - 90) < 1e-6);
  assert.ok(Math.abs(angleBetweenVectors({ x: 1, y: 0, z: 0 }, { x: -1, y: 0, z: 0 }) - 180) < 1e-6);
  assert.equal(angleBetweenVectors({ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }), null);
  assert.equal(angleBetweenVectors(null, { x: 1, y: 0, z: 0 }), null);
});

test('distanceBetweenPoints 与 palmNormalFromPoints 纯几何正确', () => {
  assert.ok(Math.abs(distanceBetweenPoints({ x: 0, y: 0, z: 0 }, { x: 3, y: 4, z: 0 }) - 5) < 1e-6);
  const normal = palmNormalFromPoints({
    hand: { x: 0, y: 0, z: 0 },
    middleProximal: { x: 0, y: -0.08, z: 0 },
    indexProximal: { x: -0.03, y: -0.08, z: 0 },
    littleProximal: { x: 0.03, y: -0.08, z: 0 },
  });
  assert.deepEqual(normal, [0, 0, 1]);
  assert.equal(
    palmNormalFromPoints({
      hand: { x: 0, y: 0, z: 0 },
      middleProximal: { x: 0, y: 0, z: 0 },
      indexProximal: { x: 1, y: 0, z: 0 },
      littleProximal: { x: -1, y: 0, z: 0 },
    }),
    null,
  );
});

test('computePalmOpposition 区分掌心相向与手背相向（有向对齐）', () => {
  const leftHand = { x: 0.5, y: 1, z: 0.3 };
  const rightHand = { x: -0.5, y: 1, z: 0.3 };
  const facing = computePalmOpposition(leftHand, rightHand, [-1, 0, 0], [1, 0, 0]);
  assert.ok(Math.abs(facing.dot + 1) < 1e-6);
  assert.ok(Math.abs(facing.alignment - 1) < 1e-6);

  const reversed = computePalmOpposition(leftHand, rightHand, [1, 0, 0], [-1, 0, 0]);
  assert.ok(Math.abs(reversed.dot + 1) < 1e-6);
  assert.ok(Math.abs(reversed.alignment + 1) < 1e-6, '手背相向时 dot 同样为 -1，但有向对齐必须为 -1');
  assert.equal(computePalmOpposition(leftHand, rightHand, null, [1, 0, 0]), null);
});

test('sampleTimes 生成含末端的等间隔采样', () => {
  const times = sampleTimes(1.6, 30);
  assert.equal(times.length, 49);
  assert.equal(times[0], 0);
  assert.equal(times[times.length - 1], 1.6);
  assert.ok(times.every((value, index) => index === 0 || value > times[index - 1]));

  assert.equal(sampleTimes(1, 30).length, 31);
  assert.equal(sampleTimes(0.5, 10).length, 6);
  assert.deepEqual(sampleTimes(0, 30), [0]);
  assert.equal(sampleTimes(1, 0).length, 31);
});

test('computeJointMetrics 由世界坐标算出肘/膝/腕角度、掌心、手高与脚高', () => {
  const vrm = makeFakeVrm();
  const metrics = computeJointMetrics(vrm);

  assert.ok(Math.abs(metrics.elbowFlexionDeg.right - 90) < 1e-5);
  assert.ok(Math.abs(metrics.elbowFlexionDeg.left - 0) < 1e-5);
  assert.ok(Math.abs(metrics.kneeFlexionDeg.left - 90) < 1e-5);
  assert.ok(Math.abs(metrics.kneeFlexionDeg.right - 0) < 1e-5);
  assert.ok(Math.abs(metrics.wristFlexionDeg.right - 0) < 1e-5);
  assert.equal(metrics.wristFlexionDeg.left, null);
  assert.deepEqual(metrics.palmNormal.right, [0, 0, 1]);
  assert.equal(metrics.palmNormal.left, null);
  assert.ok(Math.abs(metrics.handHeightRelativeHeadM.right - -0.42) < 1e-5);
  assert.ok(Math.abs(metrics.handHeightRelativeHeadM.left - -0.72) < 1e-5);
  assert.ok(Math.abs(metrics.handDistanceM - Math.sqrt(0.58)) < 1e-5);
  assert.ok(Math.abs(metrics.footHeightM.left - 0.45) < 1e-5);
  assert.ok(Math.abs(metrics.footHeightM.right - 0.05) < 1e-5);
  assert.ok(Math.abs(metrics.headChestPitchDeg) < 1e-5);
  assert.ok(Math.abs(metrics.headTiltFromVerticalDeg) < 1e-5);
  assert.ok(Math.abs(metrics.trunkFoldDeg) < 1e-5);
  assert.deepEqual(metrics.footHorizontalSpeedMps, { left: null, right: null });
  assert.ok(metrics.handAxisOrder > 0.9, '未穿插时双手连线应与肩线同向');
  assert.equal(metrics.thumbDirection.right, null, '缺少拇指骨时返回 null');

  const grounded = computeJointMetrics(vrm, { groundY: 0.05 });
  assert.ok(Math.abs(grounded.footHeightM.left - 0.4) < 1e-5);
  assert.ok(Math.abs(grounded.footHeightM.right) < 1e-5);
});

test('computeJointMetrics 对缺失核心骨抛错，不伪造数据', () => {
  const vrm = makeFakeVrm({ head: null });
  assert.throws(() => computeJointMetrics(vrm), /缺少核心 humanoid 骨：head/);
});

test('T-pose 双掌法线符号一致（左右镜像不再反向）', { skip: !fs.existsSync(VRM0) || !fs.existsSync(VRM1) }, async () => {
  const motion = {
    id: 'test.tpose',
    origin: 'self-authored',
    license: 'CC0-1.0',
    author: 'test',
    durationMs: 100,
    fps: 10,
    tracks: { head: [{ at: 0, rotation: [0, 0, 0] }] },
  };
  const { json, bin } = buildVrmaFromMotion(motion);
  const vrmaBuffer = toGlb(json, bin);
  for (const modelFile of [VRM0, VRM1]) {
    const { vrm, scene } = await loadVrmModel(modelFile, {});
    const { clip } = await loadVrmaClip(vrmaBuffer, vrm);
    const result = await sampleClipMetrics({ vrm, clip, scene, sampleFps: 10 });
    const { left, right } = result.samples[0].metrics.palmNormal;
    assert.ok(left[1] < -0.8 && right[1] < -0.8, 'T-pose 双掌应同向朝下');
    const dot = left[0] * right[0] + left[1] * right[1] + left[2] * right[2];
    assert.ok(dot > 0.8, `左右掌心法线应同向，dot=${dot}`);
  }
});

test('无头加载 VRM0/VRM1 并对原创 wave 采样', { skip: !fs.existsSync(VRM0) || !fs.existsSync(VRM1) }, async () => {
  const motion = JSON.parse(fs.readFileSync(PILOT_WAVE, 'utf8'));
  const { json, bin } = buildVrmaFromMotion(motion);
  const vrmaBuffer = toGlb(json, bin);

  for (const [label, modelFile, rig] of [['VRM0', VRM0, 'vrm0'], ['VRM1', VRM1, 'vrm1']]) {
    const { vrm, scene } = await loadVrmModel(modelFile, { rig });
    const { clip } = await loadVrmaClip(vrmaBuffer, vrm);
    const result = await sampleClipMetrics({ vrm, clip, scene, sampleFps: 30 });

    assert.equal(result.durationSec, 1.6);
    assert.equal(result.samples.length, 49);
    const raised = result.samples.filter((sample) => sample.metrics.handHeightRelativeHeadM.right > 0.15);
    assert.ok(raised.length > 0, `${label}: 应有手高于头的帧`);
    const peakPalmZ = Math.max(...raised.map((sample) => sample.metrics.palmNormal.right[2]));
    assert.ok(peakPalmZ > 0.7, `${label}: 抬手峰值掌心应朝前（z=${peakPalmZ}）`);
    assert.ok(
      result.samples.some((sample) => sample.metrics.footHorizontalSpeedMps.right !== null),
      `${label}: 应采样到脚部水平速度`,
    );
    assert.ok(Number.isFinite(result.samples[0].metrics.elbowFlexionDeg.right));
    assert.ok(Number.isFinite(result.samples[0].metrics.kneeFlexionDeg.left));
  }
});
