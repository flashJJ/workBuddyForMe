import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildVrmaFromMotion } from '../procedural-to-vrma.mjs';
import { toGlb } from '../bvh-to-vrma.mjs';
import { inspectVrmaBuffer } from '../inspect-vrma.mjs';
import { analyzeVrmaJoints } from '../analyze-vrma-joints.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');
const VRM0 = path.join(ROOT, 'apps/web/public/vrm/models/xuetuan.vrm');
const VRM1 = path.join(ROOT, 'apps/web/scripts/fixtures/vrm/VRM1_Constraint_Twist_Sample.vrm');
const SOURCES = path.resolve(HERE, '../sources/gesture');

function loadSource(name) {
  return JSON.parse(fs.readFileSync(path.join(SOURCES, `${name}.json`), 'utf8'));
}

function bakeToTemp(t, motion, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'motion.vrma');
  const { json, bin } = buildVrmaFromMotion(motion);
  const buffer = toGlb(json, bin);
  fs.writeFileSync(file, buffer);
  return { file, buffer };
}

test('beckon：静态检查与双 rig 语义/expectations 全通过', { skip: !fs.existsSync(VRM0) || !fs.existsSync(VRM1) }, async (t) => {
  const motion = loadSource('beckon');
  const { file, buffer } = bakeToTemp(t, motion, 'wbfm-beckon-');
  const inspect = inspectVrmaBuffer(buffer, { file: 'beckon.vrma' });
  assert.equal(inspect.ok, true, inspect.errors.join('; '));
  assert.equal(inspect.animations[0].duration, 1.6);
  assert.equal(inspect.humanoidBones, 55);
  for (const bone of ['rightHand', 'rightIndexProximal', 'rightMiddleProximal', 'rightLittleDistal']) {
    assert.ok(inspect.animations[0].bones.includes(bone), `缺少手指轨道：${bone}`);
  }
  assert.equal(inspect.animations[0].bones.includes('rightThumbProximal'), false, '拇指应保持不动');

  for (const modelFile of [VRM0, VRM1]) {
    const report = await analyzeVrmaJoints({ vrmFile: modelFile, vrmaFile: file, sampleFps: 30, generatedAt: '2026-12-23T00:00:00.000Z' });
    assert.equal(report.summary.errors, 0);
    assert.equal(report.summary.warnings, 0, `${report.vrm.rig} 不应有 warning`);
    assert.equal(report.findings.some((f) => f.ruleId === 'semantic-unmet'), false);
    assert.equal(report.findings.some((f) => f.ruleId === 'expectation-unmet'), false);
    assert.ok(report.findings.some((f) => f.ruleId === 'semantic-met' && f.metricId === 'palm-normal'));
    assert.ok(report.findings.some((f) => f.ruleId === 'semantic-met' && f.metricId === 'expression-weight'));
    const handHeight = report.metrics.find((m) => m.metricId === 'hand-height-relative-head-m' && m.side === 'right');
    assert.ok(handHeight && handHeight.max >= -0.12, `${report.vrm.rig} 右手应抬到肩前/头部附近`);
  }
});
