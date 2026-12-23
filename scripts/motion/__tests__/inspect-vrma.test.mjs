import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildVrmaFromMotion } from '../procedural-to-vrma.mjs';
import { inspectVrmaBuffer, parseGlb } from '../inspect-vrma.mjs';
import { toGlb } from '../bvh-to-vrma.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BOOTH_WAVE = path.resolve(HERE, '../../../apps/web/public/motions/booth/r2_926_wave.vrma');

const MOTION = {
  id: 'test.inspect',
  origin: 'self-authored',
  license: 'CC0-1.0',
  author: 'test',
  durationMs: 600,
  fps: 30,
  tracks: {
    rightUpperArm: [
      { at: 0, rotation: [0, 0, 78] },
      { at: 600, rotation: [0, 0, -70] },
    ],
  },
};

function validGlb() {
  const { json, bin } = buildVrmaFromMotion(MOTION);
  return { glb: toGlb(json, bin), json, bin };
}

test('合法 VRMA 通过并输出帧率/时长/骨骼/哈希', () => {
  const { glb } = validGlb();
  const report = inspectVrmaBuffer(glb, { file: 'ok.vrma' });
  assert.equal(report.ok, true);
  assert.deepEqual(report.errors, []);
  assert.equal(report.humanoidBones, 55);
  assert.equal(report.restHipsY, 0.94);
  assert.equal(report.specVersion, '1.0');
  assert.equal(report.animations[0].duration, 0.6);
  assert.equal(report.animations[0].fps, 30);
  assert.deepEqual(report.animations[0].bones, ['rightUpperArm']);
  assert.match(report.sha256, /^[0-9a-f]{64}$/);
});

test('拒绝非 GLB、缺少扩展与缺少核心骨骼', () => {
  assert.equal(inspectVrmaBuffer(Buffer.from('not glb')).ok, false);
  const { glb, json, bin } = validGlb();
  const noExt = structuredClone(json);
  delete noExt.extensions;
  const r1 = inspectVrmaBuffer(toGlb(noExt, bin));
  assert.equal(r1.ok, false);
  assert.ok(r1.errors.some((e) => e.includes('VRMC_vrm_animation')));
  const noHead = structuredClone(json);
  delete noHead.extensions.VRMC_vrm_animation.humanoid.humanBones.head;
  const r2 = inspectVrmaBuffer(toGlb(noHead, bin));
  assert.equal(r2.ok, false);
  assert.ok(r2.errors.some((e) => e.includes('head')));
  assert.ok(glb.length > 0);
});

test('拒绝未归一化四元数与非法 translation 轨道', () => {
  const { glb } = validGlb();
  const { json, bin } = parseGlb(glb);
  const channel = json.animations[0].channels[0];
  const output = json.animations[0].samplers[channel.sampler].output;
  const accessor = json.accessors[output];
  const view = json.bufferViews[accessor.bufferView];
  const copy = Buffer.from(bin);
  copy.writeFloatLE(2, (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0));
  const r1 = inspectVrmaBuffer(toGlb(json, copy));
  assert.equal(r1.ok, false);
  assert.ok(r1.errors.some((e) => e.includes('未归一化')));

  const badPath = structuredClone(json);
  badPath.animations[0].channels[0].target.path = 'translation';
  const r2 = inspectVrmaBuffer(toGlb(badPath, bin));
  assert.equal(r2.ok, false);
  assert.ok(r2.errors.some((e) => e.includes('仅 hips 允许 translation')));
});

test('BOOTH 标准 VRMA 的 J_hips 与表达式节点 translation 不误报', { skip: !fs.existsSync(BOOTH_WAVE) }, () => {
  const report = inspectVrmaBuffer(fs.readFileSync(BOOTH_WAVE), { file: 'r2_926_wave.vrma' });
  assert.equal(report.ok, true);
  assert.equal(report.errors.some((error) => error.includes('translation')), false);
});

test('外部素材缺少 extras 只告警；髋高过低告警', () => {
  const { json, bin } = validGlb();
  const noExtras = structuredClone(json);
  delete noExtras.asset.extras;
  noExtras.nodes[0].translation[1] = 0;
  const report = inspectVrmaBuffer(toGlb(noExtras, bin));
  assert.equal(report.ok, true);
  assert.ok(report.warnings.some((w) => w.includes('origin/license')));
  assert.ok(report.warnings.some((w) => w.includes('rest hips')));
});
