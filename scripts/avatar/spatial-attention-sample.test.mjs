import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeSpatialSample, SPATIAL_SAMPLE_SCHEMA } from './spatial-attention-sample.mjs';

function spatialSample({ at = 0, ...overrides } = {}) {
  return {
    at,
    spatial: {
      frameId: 10, attentionYaw: 0.5, movementYaw: 0, turnYaw: 0.5,
      sceneFacingCurrent: 0, sceneFacingLock: 0, rootYaw: 0, delta: 0.5,
      effectiveBodyYaw: 0.5, sceneRotationY: 0.5,
      decision: {
        attentionId: 'a1', generation: 1, expiresAt: 5000, bodyYawTarget: 0.5,
        remainingHeadYaw: 0, remainingHeadPitch: 0.01, spineYaw: 0.02,
        gazeWeight: 1, capability: 'full-body', explicitFaceAway: false, movementYaw: 0,
      },
      ...overrides,
    },
  };
}

test('无 VRM / 无探针时能力保持 null 且降级，不用 0 冒充', () => {
  const report = summarizeSpatialSample({
    capability: { probeAvailable: false }, samples: [], pageErrors: [],
  });
  assert.equal(report.schema, SPATIAL_SAMPLE_SCHEMA);
  assert.equal(report.status, 'degraded');
  assert.deepEqual({
    lookAt: report.capability.lookAt,
    headBone: report.capability.headBone,
    neckBone: report.capability.neckBone,
    footBones: report.capability.footBones,
    modelHash: report.capability.modelHash,
    rig: report.capability.rig,
  }, {
    lookAt: null, headBone: null, neckBone: null, footBones: null, modelHash: null, rig: null,
  });
  assert.equal(report.summary.frameStart, null);
  assert.equal(report.summary.frameAdvance, null);
  assert.equal(report.summary.maxSceneDeltaGap, null);
  assert.equal(report.durationMs, null);
});

test('VRM 缺 lookAt/头骨/脚骨为 degraded 并保留布尔原值', () => {
  const report = summarizeSpatialSample({
    capability: {
      probeAvailable: true, vrm: true, rig: 'vrm1', lookAt: false, headBone: false,
      neckBone: true, footBones: { left: false, right: false }, modelHash: 'deadbeef', actors: 1,
    },
    samples: [spatialSample({ decision: null })],
    pageErrors: [],
  });
  assert.equal(report.status, 'degraded');
  assert.equal(report.capability.lookAt, false);
  assert.equal(report.capability.headBone, false);
  assert.deepEqual(report.capability.footBones, { left: false, right: false });
  assert.equal(report.capability.actors, 1);
  assert.equal(report.summary.attentionCapabilities.length, 0);
});

test('正常 VRM 汇总帧推进、场景回读差和注意力能力', () => {
  const report = summarizeSpatialSample({
    label: 'eight-0', role: 'pet', buildId: 'build-1',
    capability: {
      probeAvailable: true, vrm: true, rig: 'vrm1', lookAt: true, headBone: true,
      neckBone: true, footBones: { left: true, right: true }, modelHash: '1234abcd', actors: 1,
    },
    samples: [
      spatialSample({ at: 0 }),
      spatialSample({ at: 100, frameId: 13, sceneRotationY: 0.72, delta: 0.7, effectiveBodyYaw: 0.7 }),
    ],
    pageErrors: [],
  });
  assert.equal(report.status, 'ok');
  assert.equal(report.summary.sampleCount, 2);
  assert.equal(report.summary.spatialSampleCount, 2);
  assert.equal(report.summary.frameStart, 10);
  assert.equal(report.summary.frameEnd, 13);
  assert.equal(report.summary.frameAdvance, 3);
  assert.equal(report.summary.maxSceneDeltaGap, 0.02);
  assert.deepEqual(report.summary.attentionCapabilities, ['full-body']);
  assert.equal(report.summary.final.spatial.decision.attentionId, 'a1');
  assert.equal(report.durationMs, 100);
});

test('VRM0 的 baseSceneRotationY=π 不计入 scene 回读误差', () => {
  const report = summarizeSpatialSample({
    capability: {
      probeAvailable: true, vrm: true, rig: 'vrm0', lookAt: true, headBone: true,
      neckBone: true, footBones: { left: true, right: true }, modelHash: 'b0a79f9b', actors: 1,
    },
    samples: [spatialSample({
      frameId: 20, delta: 0.5, effectiveBodyYaw: Math.PI + 0.5, sceneRotationY: Math.PI + 0.5,
    })],
    pageErrors: [],
  });
  assert.equal(report.status, 'ok');
  assert.equal(report.summary.maxSceneDeltaGap, 0);
  assert.equal(report.samples[0].spatial.effectiveBodyYaw, Math.PI + 0.5);
});

test('头颈叠加角与 lookAt 目标纳入采样；缺失/非法字段保持 null', () => {
  const report = summarizeSpatialSample({
    capability: {
      probeAvailable: true, vrm: true, lookAt: true, headBone: true, neckBone: true,
      footBones: { left: true, right: true }, modelHash: '1234abcd', actors: 1,
    },
    samples: [
      spatialSample({
        frameId: 30, attentionYaw: 0.5,
        headOverlay: {
          headYaw: 0.21, headPitch: -0.08, spineYaw: 0.04,
          eyeSaccade: { yaw: 0.01, pitch: 0.002 },
          headSaccade: { yaw: 0.02, pitch: -0.01 },
          lookAt: true, gazeTarget: [1, 2, 3],
        },
      }),
      spatialSample({
        at: 100, frameId: 33, headOverlay: {
          headYaw: Number.NaN, headPitch: Number.POSITIVE_INFINITY, spineYaw: 0.02,
          lookAt: false, gazeTarget: [1, Number.NaN, 3],
        },
      }),
      spatialSample({ at: 200, frameId: 36, headOverlay: null }),
    ],
    pageErrors: [],
  });
  assert.deepEqual(report.samples[0].spatial.head, {
    headYaw: 0.21, headPitch: -0.08, spineYaw: 0.04,
    eyeSaccade: { yaw: 0.01, pitch: 0.002 },
    headSaccade: { yaw: 0.02, pitch: -0.01 },
    lookAt: true, gazeTarget: [1, 2, 3],
  });
  assert.equal(report.samples[1].spatial.head.headYaw, null);
  assert.equal(report.samples[1].spatial.head.headPitch, null);
  assert.equal(report.samples[1].spatial.head.spineYaw, 0.02);
  assert.equal(report.samples[1].spatial.head.gazeTarget, null);
  assert.equal(report.samples[1].spatial.head.lookAt, false);
  assert.equal(report.samples[2].spatial.head, null);
  assert.deepEqual(report.summary.head, {
    samples: 2, maxAbsHeadYaw: 0.21, maxAbsHeadPitch: 0.08,
    maxAbsSpineYaw: 0.04, gazeTargetSamples: 1,
  });
  const empty = summarizeSpatialSample({ capability: { vrm: true }, samples: [], pageErrors: [] });
  assert.deepEqual(empty.summary.head, {
    samples: 0, maxAbsHeadYaw: null, maxAbsHeadPitch: null,
    maxAbsSpineYaw: null, gazeTargetSamples: 0,
  });
});

test('REST 摘要稳定时 summary.rest 只列一个 hash；缺失保持 null', () => {
  const rest = { bones: 55, hash: 'a1b2c3d4', drift: 0.031 };
  const report = summarizeSpatialSample({
    capability: { vrm: true },
    samples: [
      spatialSample({ frameId: 40, rest }),
      spatialSample({ at: 100, frameId: 43, rest: { ...rest, drift: 0.07 } }),
      spatialSample({ at: 200, frameId: 46, rest: null }),
    ],
    pageErrors: [],
  });
  assert.equal(report.samples[0].spatial.rest.hash, 'a1b2c3d4');
  assert.equal(report.samples[2].spatial.rest, null);
  assert.deepEqual(report.summary.rest, {
    samples: 2, bones: 55, initialHash: 'a1b2c3d4', finalHash: 'a1b2c3d4',
    distinctHashes: ['a1b2c3d4'], distinctHashCount: 1, maxDrift: 0.07,
  });
  const drifted = summarizeSpatialSample({
    capability: { vrm: true },
    samples: [
      spatialSample({ frameId: 50, rest }),
      spatialSample({ at: 100, frameId: 53, rest: { ...rest, hash: 'deadbeef' } }),
    ],
    pageErrors: [],
  });
  assert.equal(drifted.summary.rest.distinctHashCount, 2);
  assert.equal(drifted.summary.rest.finalHash, 'deadbeef');
  const empty = summarizeSpatialSample({ capability: { vrm: true }, samples: [], pageErrors: [] });
  assert.deepEqual(empty.summary.rest, {
    samples: 0, bones: null, initialHash: null, finalHash: null,
    distinctHashes: [], distinctHashCount: 0, maxDrift: null,
  });
  const malformed = summarizeSpatialSample({
    capability: { vrm: true },
    samples: [spatialSample({ frameId: 60, rest: { bones: -1, hash: 'XYZ', drift: Number.NaN } })],
    pageErrors: [],
  });
  assert.deepEqual(malformed.samples[0].spatial.rest, { bones: null, hash: null, drift: null });
});

test('手臂求解审计按同帧 frameId 与 delta 对齐，错配可检出', () => {
  const arm = { frameId: 10, yaw: 0.5, upper: [0, -1, 0], lower: [0, -0.2, 1] };
  const report = summarizeSpatialSample({
    capability: { vrm: true },
    samples: [
      spatialSample({ frameId: 10, arm }),
      spatialSample({ at: 100, frameId: 13, delta: 0.7, arm: { ...arm, frameId: 13, yaw: 0.7 } }),
      spatialSample({ at: 200, frameId: 16, arm: null }),
    ],
    pageErrors: [],
  });
  assert.deepEqual(report.samples[0].spatial.arm, arm);
  assert.equal(report.samples[2].spatial.arm, null);
  assert.deepEqual(report.summary.arm, {
    samples: 2, frameIdChecked: 2, frameIdMismatches: 0,
    yawChecked: 2, yawMismatches: 0, maxArmYawError: 0,
  });
  const mismatch = summarizeSpatialSample({
    capability: { vrm: true },
    samples: [
      spatialSample({ frameId: 20, arm: { ...arm, frameId: 19, yaw: 0.6 } }),
    ],
    pageErrors: [],
  });
  assert.equal(mismatch.summary.arm.frameIdMismatches, 1);
  assert.equal(mismatch.summary.arm.yawMismatches, 1);
  assert.equal(mismatch.summary.arm.maxArmYawError, 0.1);
  const empty = summarizeSpatialSample({ capability: { vrm: true }, samples: [], pageErrors: [] });
  assert.deepEqual(empty.summary.arm, {
    samples: 0, frameIdChecked: 0, frameIdMismatches: null,
    yawChecked: 0, yawMismatches: null, maxArmYawError: null,
  });
  const malformed = summarizeSpatialSample({
    capability: { vrm: true },
    samples: [spatialSample({ arm: { frameId: -1, yaw: Number.NaN, upper: [0, 1], lower: null } })],
    pageErrors: [],
  });
  assert.deepEqual(malformed.samples[0].spatial.arm, { frameId: null, yaw: null, upper: null, lower: null });
});

test('父节点世界 yaw 独立采样：缺失保持 null，非法归 null', () => {
  const report = summarizeSpatialSample({
    capability: { vrm: true },
    samples: [
      spatialSample({ frameId: 70, parentWorldYaw: 0 }),
      spatialSample({ at: 100, frameId: 73, parentWorldYaw: 0.35 }),
      spatialSample({ at: 200, frameId: 76, parentWorldYaw: Number.NaN }),
    ],
    pageErrors: [],
  });
  assert.equal(report.samples[0].spatial.parentWorldYaw, 0);
  assert.equal(report.samples[1].spatial.parentWorldYaw, 0.35);
  assert.equal(report.samples[2].spatial.parentWorldYaw, null);
  assert.deepEqual(report.summary.parentWorld, {
    samples: 2, distinct: [0, 0.35], maxAbs: 0.35,
  });
  const empty = summarizeSpatialSample({ capability: { vrm: true }, samples: [], pageErrors: [] });
  assert.deepEqual(empty.summary.parentWorld, { samples: 0, distinct: [], maxAbs: null });
});

test('骨骼四元数实际合成角采样：四元数与角度保留、缺失/非法归一 null', () => {
  const boneComposite = {
    head: { yaw: 0.1, pitch: -0.05, roll: 0.02, quat: [0, 0.05, 0, 0.998] },
    neck: { yaw: 0.03, pitch: 0.02, roll: 0.01, quat: [0.01, 0.015, 0, 0.999] },
    spine: { yaw: 0.12, pitch: 0, roll: 0, quat: [0, 0.06, 0, 0.998] },
    chain: { yaw: 0.13, pitch: -0.03, roll: 0.03 },
  };
  const report = summarizeSpatialSample({
    capability: { vrm: true },
    samples: [
      spatialSample({ frameId: 80, boneComposite }),
      spatialSample({
        at: 100, frameId: 83,
        boneComposite: {
          ...boneComposite,
          head: { yaw: Number.NaN, pitch: 0.02, roll: 0.01, quat: [0, Number.POSITIVE_INFINITY, 0, 1] },
        },
      }),
      spatialSample({ at: 200, frameId: 86, boneComposite: null }),
    ],
    pageErrors: [],
  });
  assert.deepEqual(report.samples[0].spatial.boneComposite, boneComposite);
  assert.equal(report.samples[1].spatial.boneComposite.head.yaw, null);
  assert.equal(report.samples[1].spatial.boneComposite.head.quat, null);
  assert.equal(report.samples[1].spatial.boneComposite.head.pitch, 0.02);
  assert.equal(report.samples[2].spatial.boneComposite, null);
  assert.deepEqual(report.summary.boneComposite, {
    samples: 2, quatCoverage: 1,
    maxAbsHeadYaw: 0.1, maxAbsHeadPitch: 0.05, maxAbsNeckYaw: 0.03, maxAbsSpineYaw: 0.12,
    maxAbsChainYaw: 0.13, maxAbsChainPitch: 0.03, maxAbsChainRoll: 0.03,
  });
  const empty = summarizeSpatialSample({ capability: { vrm: true }, samples: [], pageErrors: [] });
  assert.equal(empty.summary.boneComposite.samples, 0);
  assert.equal(empty.summary.boneComposite.quatCoverage, 0);
  assert.equal(empty.summary.boneComposite.maxAbsChainYaw, null);
});

test('非有限字段归一为 null，不产生 NaN/Infinity；页面错误脱敏', () => {
  const report = summarizeSpatialSample({
    capability: { probeAvailable: true, vrm: true, lookAt: true, headBone: true, modelHash: 'C:\\bad' },
    samples: [spatialSample({
      frameId: 9, delta: Number.NaN, sceneRotationY: Number.POSITIVE_INFINITY,
      attentionYaw: Number.NaN,
      decision: { attentionId: 'x'.repeat(80), generation: 1, bodyYawTarget: Number.NaN, capability: 'full-body' },
    })],
    pageErrors: ['load http://x/pet?token=abc&meeting=private at C:\\Users\\aa707\\secret.vrm'],
  });
  assert.equal(report.capability.modelHash, null);
  assert.equal(report.samples[0].spatial.delta, null);
  assert.equal(report.samples[0].spatial.sceneRotationY, null);
  assert.equal(report.samples[0].spatial.attentionYaw, null);
  assert.equal(report.samples[0].spatial.decision.attentionId.length, 64);
  assert.equal(report.summary.maxSceneDeltaGap, null);
  assert.equal(JSON.stringify(report).includes('NaN'), false);
  assert.equal(report.pageErrors[0].includes('abc'), false);
  assert.equal(report.pageErrors[0].includes('aa707'), false);
  assert.match(report.pageErrors[0], /\[QUERY_REDACTED\]/);
  assert.match(report.pageErrors[0], /\[LOCAL_PATH\]/);
});
