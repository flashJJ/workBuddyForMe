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

test('please：静态检查与双 rig 语义/expectations 全通过', { skip: !fs.existsSync(VRM0) || !fs.existsSync(VRM1) }, async (t) => {
  const motion = loadSource('please');
  const { file, buffer } = bakeToTemp(t, motion, 'wbfm-please-');
  const inspect = inspectVrmaBuffer(buffer, { file: 'please.vrma' });
  assert.equal(inspect.ok, true, inspect.errors.join('; '));
  assert.equal(inspect.animations[0].duration, 2.4);
  assert.equal(inspect.humanoidBones, 55);
  for (const bone of ['spine', 'chest', 'head', 'leftUpperArm', 'leftHand', 'rightUpperArm', 'rightHand']) {
    assert.ok(inspect.animations[0].bones.includes(bone), `缺少骨骼轨道：${bone}`);
  }

  for (const modelFile of [VRM0, VRM1]) {
    const report = await analyzeVrmaJoints({ vrmFile: modelFile, vrmaFile: file, sampleFps: 30, generatedAt: '2026-12-23T00:00:00.000Z' });
    assert.equal(report.summary.errors, 0);
    assert.equal(report.summary.warnings, 0, `${report.vrm.rig} 不应有 warning`);
    assert.equal(report.findings.some((f) => f.ruleId === 'semantic-unmet'), false);
    assert.equal(report.findings.some((f) => f.ruleId === 'expectation-unmet'), false);
    for (const metricId of ['palm-opposition', 'finger-direction', 'thumb-direction', 'hand-order', 'contact-cycle-count', 'expression-weight']) {
      assert.ok(
        report.findings.some((f) => f.ruleId === 'semantic-met' && f.metricId === metricId),
        `${report.vrm.rig} 缺少 semantic-met：${metricId}`,
      );
    }
    const opposition = report.findings.find((f) => f.ruleId === 'semantic-met' && f.metricId === 'palm-opposition');
    assert.ok(opposition.evidence.dot <= -0.7 && opposition.evidence.alignment >= 0.7, `${report.vrm.rig} 掌心未相向`);
    const distance = report.metrics.find((m) => m.metricId === 'hand-distance-m');
    assert.ok(distance && distance.min <= 0.03, `${report.vrm.rig} 双手未合拢`);
    const relaxed = report.metrics.find((m) => m.metricId === 'expression-weight' && m.side === 'relaxed');
    assert.ok(relaxed && relaxed.max >= 0.4, `${report.vrm.rig} relaxed 表情权重不足`);
  }
});

test('please 负例：掌心反向/手指朝下时探针判伪', { skip: !fs.existsSync(VRM0) }, async (t) => {
  const motion = structuredClone(loadSource('please'));
  for (const [bone, rotation] of [['rightHand', [15, -30, 30]], ['leftHand', [15, 30, -30]]]) {
    for (const key of motion.tracks[bone]) key.rotation = [...rotation];
  }
  const { file } = bakeToTemp(t, motion, 'wbfm-please-neg-');
  const report = await analyzeVrmaJoints({ vrmFile: VRM0, vrmaFile: file, sampleFps: 30, generatedAt: '2026-12-23T00:00:00.000Z' });
  assert.ok(report.findings.some((f) => f.ruleId === 'semantic-unmet' && f.metricId === 'palm-opposition'), '掌心反向应判 semantic-unmet');
  assert.ok(report.findings.some((f) => f.ruleId === 'semantic-unmet' && f.metricId === 'finger-direction'), '手指朝下应判 semantic-unmet');
  assert.ok(report.findings.some((f) => f.ruleId === 'expectation-unmet' && f.metricId === 'finger-direction'), 'expectation finger-direction-up 应 unmet');
});

test('tremble：静态检查与双 rig 语义/expectations 全通过', { skip: !fs.existsSync(VRM0) || !fs.existsSync(VRM1) }, async (t) => {
  const motion = loadSource('tremble');
  const { file, buffer } = bakeToTemp(t, motion, 'wbfm-tremble-');
  const inspect = inspectVrmaBuffer(buffer, { file: 'tremble.vrma' });
  assert.equal(inspect.ok, true, inspect.errors.join('; '));
  assert.equal(inspect.animations[0].duration, 2.4);
  assert.equal(inspect.humanoidBones, 55);

  for (const modelFile of [VRM0, VRM1]) {
    const report = await analyzeVrmaJoints({ vrmFile: modelFile, vrmaFile: file, sampleFps: 30, generatedAt: '2026-12-24T00:00:00.000Z' });
    assert.equal(report.summary.errors, 0);
    assert.equal(report.summary.warnings, 0, `${report.vrm.rig} 不应有 warning`);
    assert.equal(report.findings.some((f) => f.ruleId === 'semantic-unmet'), false);
    assert.equal(report.findings.some((f) => f.ruleId === 'expectation-unmet'), false);
    for (const side of ['left', 'right']) {
      const height = report.metrics.find((m) => m.metricId === 'hand-height-relative-head-m' && m.side === side);
      assert.ok(height && height.max >= -0.35, `${report.vrm.rig} ${side} 手未护在胸前`);
    }
    const sad = report.metrics.find((m) => m.metricId === 'expression-weight' && m.side === 'sad');
    assert.ok(sad && sad.max >= 0.5, `${report.vrm.rig} sad 表情权重不足`);
  }
});

test('ok：静态检查与双 rig 语义/expectations 全通过', { skip: !fs.existsSync(VRM0) || !fs.existsSync(VRM1) }, async (t) => {
  const motion = loadSource('ok');
  const { file, buffer } = bakeToTemp(t, motion, 'wbfm-ok-');
  const inspect = inspectVrmaBuffer(buffer, { file: 'ok.vrma' });
  assert.equal(inspect.ok, true, inspect.errors.join('; '));
  assert.equal(inspect.animations[0].duration, 2);
  for (const bone of ['rightIndexProximal', 'rightIndexIntermediate', 'rightIndexDistal', 'rightThumbMetacarpal', 'rightThumbProximal', 'rightThumbDistal']) {
    assert.ok(inspect.animations[0].bones.includes(bone), `缺少手指轨道：${bone}`);
  }

  for (const modelFile of [VRM0, VRM1]) {
    const report = await analyzeVrmaJoints({ vrmFile: modelFile, vrmaFile: file, sampleFps: 30, generatedAt: '2026-12-24T00:00:00.000Z' });
    assert.equal(report.summary.errors, 0);
    assert.equal(report.summary.warnings, 0, `${report.vrm.rig} 不应有 warning`);
    assert.equal(report.findings.some((f) => f.ruleId === 'semantic-unmet'), false);
    assert.equal(report.findings.some((f) => f.ruleId === 'expectation-unmet'), false);
    const palm = report.findings.find((f) => f.ruleId === 'semantic-met' && f.metricId === 'palm-normal');
    assert.ok(palm && palm.evidence.extremum >= 0.7, `${report.vrm.rig} 掌心未朝前`);
    const happy = report.metrics.find((m) => m.metricId === 'expression-weight' && m.side === 'happy');
    assert.ok(happy && happy.max >= 0.4, `${report.vrm.rig} happy 表情权重不足`);
  }
});

test('count-fingers：静态检查与双 rig 语义/expectations 全通过', { skip: !fs.existsSync(VRM0) || !fs.existsSync(VRM1) }, async (t) => {
  const motion = loadSource('count-fingers');
  const { file, buffer } = bakeToTemp(t, motion, 'wbfm-count-');
  const inspect = inspectVrmaBuffer(buffer, { file: 'count-fingers.vrma' });
  assert.equal(inspect.ok, true, inspect.errors.join('; '));
  assert.equal(inspect.animations[0].duration, 3);
  for (const bone of ['rightMiddleProximal', 'rightRingIntermediate', 'rightLittleDistal']) {
    assert.ok(inspect.animations[0].bones.includes(bone), `缺少手指轨道：${bone}`);
  }

  for (const modelFile of [VRM0, VRM1]) {
    const report = await analyzeVrmaJoints({ vrmFile: modelFile, vrmaFile: file, sampleFps: 30, generatedAt: '2026-12-24T00:00:00.000Z' });
    assert.equal(report.summary.errors, 0);
    assert.equal(report.summary.warnings, 0, `${report.vrm.rig} 不应有 warning`);
    assert.equal(report.findings.some((f) => f.ruleId === 'semantic-unmet'), false);
    assert.equal(report.findings.some((f) => f.ruleId === 'expectation-unmet'), false);
    const palm = report.findings.find((f) => f.ruleId === 'semantic-met' && f.metricId === 'palm-normal');
    assert.ok(palm && palm.evidence.extremum >= 0.7, `${report.vrm.rig} 掌心未朝前`);
    const happy = report.metrics.find((m) => m.metricId === 'expression-weight' && m.side === 'happy');
    assert.ok(happy && happy.max >= 0.4, `${report.vrm.rig} happy 表情权重不足`);
  }
});

test('tremble 负例：缺少 sad 表情时探针判伪', { skip: !fs.existsSync(VRM0) }, async (t) => {
  const motion = structuredClone(loadSource('tremble'));
  delete motion.expressions;
  const { file } = bakeToTemp(t, motion, 'wbfm-tremble-neg-');
  const report = await analyzeVrmaJoints({ vrmFile: VRM0, vrmaFile: file, sampleFps: 30, generatedAt: '2026-12-24T00:00:00.000Z' });
  assert.ok(report.findings.some((f) => f.ruleId === 'semantic-unmet' && f.metricId === 'expression-weight'));
  assert.ok(report.findings.some((f) => f.ruleId === 'expectation-unmet' && f.metricId === 'expression-weight'));
});

test('ok 负例：掌心反向时探针判伪', { skip: !fs.existsSync(VRM0) }, async (t) => {
  const motion = structuredClone(loadSource('ok'));
  for (const key of motion.tracks.rightHand) key.rotation = [0, 0, Math.abs(key.rotation[2])];
  const { file } = bakeToTemp(t, motion, 'wbfm-ok-neg-');
  const report = await analyzeVrmaJoints({ vrmFile: VRM0, vrmaFile: file, sampleFps: 30, generatedAt: '2026-12-24T00:00:00.000Z' });
  assert.ok(report.findings.some((f) => f.ruleId === 'semantic-unmet' && f.metricId === 'palm-normal'));
  assert.ok(report.findings.some((f) => f.ruleId === 'expectation-unmet' && f.metricId === 'palm-normal'));
});

test('nuzzle：静态检查与双 rig 语义/expectations 全通过', { skip: !fs.existsSync(VRM0) || !fs.existsSync(VRM1) }, async (t) => {
  const motion = loadSource('nuzzle');
  const { file, buffer } = bakeToTemp(t, motion, 'wbfm-nuzzle-');
  const inspect = inspectVrmaBuffer(buffer, { file: 'nuzzle.vrma' });
  assert.equal(inspect.ok, true, inspect.errors.join('; '));
  assert.equal(inspect.animations[0].duration, 2.6);
  assert.equal(inspect.humanoidBones, 55);

  for (const modelFile of [VRM0, VRM1]) {
    const report = await analyzeVrmaJoints({ vrmFile: modelFile, vrmaFile: file, sampleFps: 30, generatedAt: '2026-12-24T00:00:00.000Z' });
    assert.equal(report.summary.errors, 0);
    assert.equal(report.summary.warnings, 0, `${report.vrm.rig} 不应有 warning`);
    assert.equal(report.findings.some((f) => f.ruleId === 'semantic-unmet'), false);
    assert.equal(report.findings.some((f) => f.ruleId === 'expectation-unmet'), false);
    assert.ok(report.findings.some((f) => f.ruleId === 'semantic-met' && f.metricId === 'expression-weight'));
    for (const side of ['left', 'right']) {
      const height = report.metrics.find((m) => m.metricId === 'hand-height-relative-head-m' && m.side === side);
      assert.ok(height && height.max >= -0.35, `${report.vrm.rig} ${side} 手未抬到胸前`);
    }
    const happy = report.metrics.find((m) => m.metricId === 'expression-weight' && m.side === 'happy');
    assert.ok(happy && happy.max >= 0.5, `${report.vrm.rig} happy 表情权重不足`);
  }
});

test('sit-down：hips 位移烘焙与双 rig expectations 全通过', { skip: !fs.existsSync(VRM0) || !fs.existsSync(VRM1) }, async (t) => {
  const motion = loadSource('sit-down');
  const { file, buffer } = bakeToTemp(t, motion, 'wbfm-sit-down-');
  const inspect = inspectVrmaBuffer(buffer, { file: 'sit-down.vrma' });
  assert.equal(inspect.ok, true, inspect.errors.join('; '));
  assert.equal(inspect.animations[0].duration, 2.2);
  assert.equal(inspect.tracks.translations, 1);

  for (const modelFile of [VRM0, VRM1]) {
    const report = await analyzeVrmaJoints({ vrmFile: modelFile, vrmaFile: file, sampleFps: 30, generatedAt: '2026-12-24T00:00:00.000Z' });
    assert.equal(report.summary.errors, 0);
    assert.equal(report.summary.warnings, 0, `${report.vrm.rig} 不应有 warning`);
    assert.equal(report.findings.some((f) => f.ruleId === 'expectation-unmet'), false);
    const hips = report.metrics.find((m) => m.metricId === 'hips-height-m');
    assert.ok(hips && hips.min <= 0.6, `${report.vrm.rig} hips 未降低`);
    for (const side of ['left', 'right']) {
      const knee = report.metrics.find((m) => m.metricId === 'knee-flexion-deg' && m.side === side);
      assert.ok(knee && knee.max >= 70, `${report.vrm.rig} ${side} 膝盖弯曲不足`);
    }
  }
});

test('stand-up：hips 回正与双 rig expectations 全通过', { skip: !fs.existsSync(VRM0) || !fs.existsSync(VRM1) }, async (t) => {
  const motion = loadSource('stand-up');
  const { file, buffer } = bakeToTemp(t, motion, 'wbfm-stand-up-');
  const inspect = inspectVrmaBuffer(buffer, { file: 'stand-up.vrma' });
  assert.equal(inspect.ok, true, inspect.errors.join('; '));
  assert.equal(inspect.animations[0].duration, 2);
  assert.equal(inspect.tracks.translations, 1);

  for (const modelFile of [VRM0, VRM1]) {
    const report = await analyzeVrmaJoints({ vrmFile: modelFile, vrmaFile: file, sampleFps: 30, generatedAt: '2026-12-24T00:00:00.000Z' });
    assert.equal(report.summary.errors, 0);
    assert.equal(report.summary.warnings, 0, `${report.vrm.rig} 不应有 warning`);
    assert.equal(report.findings.some((f) => f.ruleId === 'expectation-unmet'), false);
    const hips = report.metrics.find((m) => m.metricId === 'hips-height-m');
    assert.ok(hips && hips.max >= 0.8, `${report.vrm.rig} hips 未回到站立高度`);
    for (const side of ['left', 'right']) {
      const knee = report.metrics.find((m) => m.metricId === 'knee-flexion-deg' && m.side === side);
      assert.ok(knee && knee.max >= 70, `${report.vrm.rig} ${side} 膝盖弯曲不足`);
    }
  }
});

test('nuzzle 负例：缺少 happy 表情时探针判伪', { skip: !fs.existsSync(VRM0) }, async (t) => {
  const motion = structuredClone(loadSource('nuzzle'));
  delete motion.expressions;
  const { file } = bakeToTemp(t, motion, 'wbfm-nuzzle-neg-');
  const report = await analyzeVrmaJoints({ vrmFile: VRM0, vrmaFile: file, sampleFps: 30, generatedAt: '2026-12-24T00:00:00.000Z' });
  assert.ok(report.findings.some((f) => f.ruleId === 'semantic-unmet' && f.metricId === 'expression-weight'));
  assert.ok(report.findings.some((f) => f.ruleId === 'expectation-unmet' && f.metricId === 'expression-weight'));
});

test('sit-down 负例：没有 hips 位移与屈膝时 expectations 判伪', { skip: !fs.existsSync(VRM0) }, async (t) => {
  const motion = structuredClone(loadSource('sit-down'));
  delete motion.translations;
  for (const bone of ['leftUpperLeg', 'rightUpperLeg', 'leftLowerLeg', 'rightLowerLeg']) {
    for (const key of motion.tracks[bone]) key.rotation = [0, 0, 0];
  }
  const { file } = bakeToTemp(t, motion, 'wbfm-sit-down-neg-');
  const report = await analyzeVrmaJoints({ vrmFile: VRM0, vrmaFile: file, sampleFps: 30, generatedAt: '2026-12-24T00:00:00.000Z' });
  assert.ok(report.findings.some((f) => f.ruleId === 'expectation-unmet' && f.metricId === 'hips-height-m'));
  assert.ok(report.findings.some((f) => f.ruleId === 'expectation-unmet' && f.metricId === 'knee-flexion-deg'));
});

test('dejected：静态检查与双 rig 语义/expectations 全通过', { skip: !fs.existsSync(VRM0) || !fs.existsSync(VRM1) }, async (t) => {
  const motion = loadSource('dejected');
  const { file, buffer } = bakeToTemp(t, motion, 'wbfm-dejected-');
  const inspect = inspectVrmaBuffer(buffer, { file: 'dejected.vrma' });
  assert.equal(inspect.ok, true, inspect.errors.join('; '));
  assert.equal(inspect.animations[0].duration, 2.4);
  assert.equal(inspect.humanoidBones, 55);

  for (const modelFile of [VRM0, VRM1]) {
    const report = await analyzeVrmaJoints({ vrmFile: modelFile, vrmaFile: file, sampleFps: 30, generatedAt: '2026-12-23T00:00:00.000Z' });
    assert.equal(report.summary.errors, 0);
    assert.equal(report.summary.warnings, 0, `${report.vrm.rig} 不应有 warning`);
    assert.equal(report.findings.some((f) => f.ruleId === 'semantic-unmet'), false);
    assert.equal(report.findings.some((f) => f.ruleId === 'expectation-unmet'), false);
    assert.ok(report.findings.some((f) => f.ruleId === 'semantic-met' && f.metricId === 'expression-weight'));
    const pitch = report.metrics.find((m) => m.metricId === 'head-chest-pitch-deg');
    assert.ok(pitch && pitch.max >= 15, `${report.vrm.rig} 头低垂不足`);
    const handHeight = report.metrics.find((m) => m.metricId === 'hand-height-relative-head-m' && m.side === 'right');
    assert.ok(handHeight && handHeight.max <= -0.25, `${report.vrm.rig} 手未自然垂落`);
    const sad = report.metrics.find((m) => m.metricId === 'expression-weight' && m.side === 'sad');
    assert.ok(sad && sad.max >= 0.5, `${report.vrm.rig} sad 表情权重不足`);
  }
});

test('dejected 负例：无 sad 表情且头不低垂时探针判伪', { skip: !fs.existsSync(VRM0) }, async (t) => {
  const motion = structuredClone(loadSource('dejected'));
  delete motion.expressions;
  for (const bone of ['neck', 'head']) {
    for (const key of motion.tracks[bone]) key.rotation = [0, 0, 0];
  }
  const { file } = bakeToTemp(t, motion, 'wbfm-dejected-neg-');
  const report = await analyzeVrmaJoints({ vrmFile: VRM0, vrmaFile: file, sampleFps: 30, generatedAt: '2026-12-23T00:00:00.000Z' });
  assert.ok(report.findings.some((f) => f.ruleId === 'semantic-unmet' && f.metricId === 'expression-weight'), '缺少 sad 表情应判 semantic-unmet');
  assert.ok(report.findings.some((f) => f.ruleId === 'expectation-unmet' && f.metricId === 'head-chest-pitch-deg'), '头不低垂应判 expectation-unmet');
});

test('stop-no：静态检查与双 rig 语义/expectations 全通过', { skip: !fs.existsSync(VRM0) || !fs.existsSync(VRM1) }, async (t) => {
  const motion = loadSource('stop-no');
  const { file, buffer } = bakeToTemp(t, motion, 'wbfm-stop-no-');
  const inspect = inspectVrmaBuffer(buffer, { file: 'stop-no.vrma' });
  assert.equal(inspect.ok, true, inspect.errors.join('; '));
  assert.equal(inspect.animations[0].duration, 1.8);
  assert.equal(inspect.humanoidBones, 55);

  for (const modelFile of [VRM0, VRM1]) {
    const report = await analyzeVrmaJoints({ vrmFile: modelFile, vrmaFile: file, sampleFps: 30, generatedAt: '2026-12-23T00:00:00.000Z' });
    assert.equal(report.summary.errors, 0);
    assert.equal(report.summary.warnings, 0, `${report.vrm.rig} 不应有 warning`);
    assert.equal(report.findings.some((f) => f.ruleId === 'semantic-unmet'), false);
    assert.equal(report.findings.some((f) => f.ruleId === 'expectation-unmet'), false);
    assert.ok(report.findings.some((f) => f.ruleId === 'semantic-met' && f.metricId === 'palm-normal'));
    assert.ok(report.findings.some((f) => f.ruleId === 'semantic-met' && f.metricId === 'expression-weight'));
    const palm = report.findings.find((f) => f.ruleId === 'semantic-met' && f.metricId === 'palm-normal');
    assert.ok(palm.evidence.extremum >= 0.7, `${report.vrm.rig} 掌心未朝前`);
    const handHeight = report.metrics.find((m) => m.metricId === 'hand-height-relative-head-m' && m.side === 'right');
    assert.ok(handHeight && handHeight.max >= -0.12, `${report.vrm.rig} 右手高度不足`);
    const relaxed = report.metrics.find((m) => m.metricId === 'expression-weight' && m.side === 'relaxed');
    assert.ok(relaxed && relaxed.max >= 0.4, `${report.vrm.rig} relaxed 表情权重不足`);
  }
});

test('stop-no 负例：掌心反向时探针判伪', { skip: !fs.existsSync(VRM0) }, async (t) => {
  const motion = structuredClone(loadSource('stop-no'));
  for (const key of motion.tracks.rightHand) key.rotation = [0, 0, Math.abs(key.rotation[2])];
  const { file } = bakeToTemp(t, motion, 'wbfm-stop-no-neg-');
  const report = await analyzeVrmaJoints({ vrmFile: VRM0, vrmaFile: file, sampleFps: 30, generatedAt: '2026-12-23T00:00:00.000Z' });
  assert.ok(report.findings.some((f) => f.ruleId === 'semantic-unmet' && f.metricId === 'palm-normal'), '掌心反向应判 semantic-unmet');
  assert.ok(report.findings.some((f) => f.ruleId === 'expectation-unmet' && f.metricId === 'palm-normal'), 'expectation palm-normal-z 应 unmet');
});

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
