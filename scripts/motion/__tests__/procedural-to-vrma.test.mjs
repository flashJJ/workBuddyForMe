import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildVrmaFromMotion,
  quatFromEulerDeg,
  sampleTrack,
  slerpQuat,
  validateMotion,
} from '../procedural-to-vrma.mjs';
import { readGlbJson, toGlb } from '../bvh-to-vrma.mjs';
import { inspectVrmaBuffer } from '../inspect-vrma.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PILOTS = path.resolve(HERE, '../pilots');

const BASE = {
  id: 'test.motion',
  origin: 'self-authored',
  license: 'CC0-1.0',
  author: 'test',
  durationMs: 1000,
  fps: 30,
  tracks: {
    head: [
      { at: 0, rotation: [0, 0, 0] },
      { at: 1000, rotation: [0, 30, 0] },
    ],
  },
};

test('欧拉角（度，XYZ）转四元数与 three 一致', () => {
  const q = quatFromEulerDeg([0, 30, 0]);
  assert.ok(Math.abs(q[1] - Math.sin(Math.PI / 12)) < 1e-6);
  assert.ok(Math.abs(q[3] - Math.cos(Math.PI / 12)) < 1e-6);
  const z = quatFromEulerDeg([0, 0, 90]);
  assert.ok(Math.abs(z[2] - Math.SQRT1_2) < 1e-6);
  assert.ok(Math.abs(z[3] - Math.SQRT1_2) < 1e-6);
  const mid = slerpQuat(quatFromEulerDeg([0, 0, 0]), quatFromEulerDeg([0, 60, 0]), 0.5);
  assert.ok(Math.abs(mid[1] - Math.sin(Math.PI / 12)) < 1e-6);
});

test('关键帧采样遵循目标帧缓动并保持首尾', () => {
  const keys = validateMotion(BASE).tracks[0].keys;
  const start = sampleTrack(keys, 0);
  const end = sampleTrack(keys, 1000);
  const half = sampleTrack(keys, 500);
  assert.deepEqual(start, [0, 0, 0, 1]);
  assert.ok(Math.abs(half[1] - Math.sin(Math.PI / 24)) < 1e-6);
  assert.ok(Math.abs(half[3] - Math.cos(Math.PI / 24)) < 1e-6);
  assert.ok(Math.abs(end[1] - Math.sin(Math.PI / 12)) < 1e-6);
  assert.ok(Math.abs(end[3] - Math.cos(Math.PI / 12)) < 1e-6);
});

test('生成标准 VRMA：humanoid 映射、帧数、时间轴与 provenance', () => {
  const { json, bin, stats } = buildVrmaFromMotion(BASE);
  assert.equal(stats.frames, 30);
  assert.equal(stats.duration, 1);
  assert.equal(stats.tracks, 1);
  assert.equal(stats.bones, 22);
  assert.deepEqual(json.extensionsUsed, ['VRMC_vrm_animation']);
  assert.equal(json.extensions.VRMC_vrm_animation.specVersion, '1.0');
  const bones = json.extensions.VRMC_vrm_animation.humanoid.humanBones;
  assert.equal(bones.hips.node, 0);
  assert.equal(bones.head.node, json.nodes.findIndex((node) => node.name === 'head'));
  assert.equal(json.nodes[0].translation[1], 0.94);
  assert.ok(json.nodes.every((node) => node.rotation === undefined), 'T-pose 静息旋转必须为单位元');
  assert.equal(json.asset.extras.origin, 'self-authored');
  assert.equal(json.asset.extras.license, 'CC0-1.0');
  assert.equal(json.animations[0].channels.length, 1);
  const channel = json.animations[0].channels[0];
  assert.equal(channel.target.node, bones.head.node);
  assert.equal(channel.target.path, 'rotation');
  const sampler = json.animations[0].samplers[channel.sampler];
  const input = json.accessors[sampler.input];
  assert.equal(input.count, 31);
  assert.equal(input.min[0], 0);
  assert.equal(input.max[0], 1);
  const glb = toGlb(json, bin);
  const round = readGlbJson(glb);
  assert.equal(round.animations[0].channels.length, 1);
  const report = inspectVrmaBuffer(glb, { file: 'test.vrma' });
  assert.equal(report.ok, true);
  assert.equal(report.tracks.rotations, 1);
  assert.equal(report.animations[0].fps, 30);
  assert.equal(report.extras.id, 'test.motion');
});

test('expectations 透传到 asset.extras，缺省不新增字段', () => {
  const withoutExpectations = buildVrmaFromMotion(BASE);
  assert.equal('expectations' in withoutExpectations.json.asset.extras, false);

  const withExpectations = buildVrmaFromMotion({
    ...BASE,
    expectations: [
      { metric: 'palm-normal-z', side: 'right', op: '>=', value: 0.7 },
      { metric: 'hand-distance', op: '<=', value: 0.05, note: '忽略的附加字段' },
    ],
  });
  assert.deepEqual(withExpectations.json.asset.extras.expectations, [
    { metric: 'palm-normal-z', side: 'right', op: '>=', value: 0.7 },
    { metric: 'hand-distance', op: '<=', value: 0.05 },
  ]);
  const report = inspectVrmaBuffer(toGlb(withExpectations.json, withExpectations.bin));
  assert.equal(report.ok, true);

  assert.throws(() => validateMotion({ ...BASE, expectations: 'bad' }), /expectations 必须是数组/);
  assert.throws(() => validateMotion({ ...BASE, expectations: [{ op: '>=', value: 1 }] }), /缺少 metric/);
  assert.throws(() => validateMotion({ ...BASE, expectations: [{ metric: 'x', op: '==', value: 1 }] }), /op 必须是/);
  assert.throws(() => validateMotion({ ...BASE, expectations: [{ metric: 'x', op: '>=', value: '1' }] }), /value 必须是有限数字/);
});

test('拒绝非法动作定义', () => {
  assert.throws(() => validateMotion({ ...BASE, origin: '' }), /origin/);
  assert.throws(() => validateMotion({ ...BASE, tracks: { notABone: [{ at: 0, rotation: [0, 0, 0] }] } }), /未知 humanoid/);
  assert.throws(() => validateMotion({ ...BASE, tracks: { head: [{ at: 0, rotation: [0, 0] }] } }), /rotation/);
  assert.throws(() => validateMotion({
    ...BASE,
    loop: true,
    tracks: { head: [{ at: 0, rotation: [0, 0, 0] }, { at: 1000, rotation: [0, 30, 0] }] },
  }), /首尾姿态/);
  assert.throws(() => validateMotion({
    ...BASE,
    tracks: { head: [{ at: 100, rotation: [0, 0, 0] }, { at: 1000, rotation: [0, 0, 0] }] },
  }), /从 0ms 开始/);
  assert.throws(() => validateMotion({
    ...BASE,
    tracks: { head: [{ at: 0, rotation: [0, 0, 0] }, { at: 500, rotation: [0, 0, 0] }] },
  }), /结束于/);
});

test('三条原创试点动作可烘焙并通过静态检查', () => {
  const expected = { 'wbfm-wave': 1.6, 'wbfm-bow': 2, 'wbfm-clap': 1.8 };
  const files = fs.readdirSync(PILOTS).filter((name) => name.endsWith('.json')).sort();
  assert.equal(files.length, 3);
  for (const file of files) {
    const motion = JSON.parse(fs.readFileSync(path.join(PILOTS, file), 'utf8'));
    const { json, bin, stats } = buildVrmaFromMotion(motion);
    const glb = toGlb(json, bin);
    const report = inspectVrmaBuffer(glb, { file });
    assert.equal(report.ok, true, `${file}: ${report.errors.join('; ')}`);
    assert.equal(report.extras.origin, 'self-authored');
    assert.equal(report.extras.license, 'CC0-1.0');
    assert.equal(stats.duration, expected[motion.id]);
    assert.ok(report.tracks.rotations >= 4);
  }
});
