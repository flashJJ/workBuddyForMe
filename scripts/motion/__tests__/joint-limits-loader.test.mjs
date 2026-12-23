import test from 'node:test';
import assert from 'node:assert/strict';
import {
  loadJointLimits,
  validateJointLimits,
  listJoints,
  getJoint,
  listMetrics,
  getMetric,
  resolveSource,
} from '../joint-limits-lib.mjs';

const catalog = loadJointLimits();

test('loader 读取 v0.3 目录并提供关节/来源查询', () => {
  assert.equal(catalog.schemaVersion, 'wbfm-joint-limits/v0.3.0');
  assert.equal(catalog.status, 'reference-only-not-enforced');
  assert.ok(listJoints().length >= 9);
  assert.equal(getJoint('knee').id, 'knee');
  assert.equal(getJoint('elbow-forearm').region, 'upper-limb');
  assert.match(resolveSource('cdc-rom-2011').url, /^https:\/\//);
  assert.throws(() => getJoint('not-a-joint'), /未知关节/);
  assert.throws(() => resolveSource('missing-source'), /未知来源/);
});

test('v0.3 指标目录包含双 rig 分析器与语义探针所需 metric', () => {
  const ids = listMetrics().map((metric) => metric.metricId);
  for (const required of [
    'elbow-flexion-deg',
    'knee-flexion-deg',
    'wrist-flexion-deg',
    'head-chest-pitch-deg',
    'hand-height-relative-head-m',
    'hand-distance-m',
    'palm-normal',
    'foot-height-m',
    'foot-horizontal-speed-mps',
    'palm-opposition',
    'hand-contact-height-m',
    'expression-weight',
    'contact-cycle-count',
    'finger-direction',
    'thumb-direction',
    'hand-order',
  ]) {
    assert.ok(ids.includes(required), `缺少 metric：${required}`);
  }

  const knee = getMetric('knee-flexion-deg');
  assert.equal(knee.jointId, 'knee');
  assert.equal(knee.sideScope, 'both');
  assert.ok(knee.sourceRefs.includes('jssf-rom-2022'));
  assert.ok(listMetrics('knee').every((metric) => metric.jointId === 'knee'));
});

test('validateJointLimits 接受当前目录', () => {
  assert.doesNotThrow(() => validateJointLimits(catalog));
});

test('validateJointLimits 拒绝重复 metric ID、未知关节和未知来源', () => {
  const duplicate = structuredClone(catalog);
  duplicate.metrics.push({ ...duplicate.metrics[0] });
  assert.throws(() => validateJointLimits(duplicate), /metricId 重复/);

  const unknownJoint = structuredClone(catalog);
  unknownJoint.metrics[0].jointId = 'missing-joint';
  assert.throws(() => validateJointLimits(unknownJoint), /引用未知关节/);

  const unknownSource = structuredClone(catalog);
  unknownSource.metrics[0].sourceRefs = ['missing-source'];
  assert.throws(() => validateJointLimits(unknownSource), /引用未知来源/);
});

test('validateJointLimits 拒绝非法 sideScope、confidence 和倒置角度区间', () => {
  const badScope = structuredClone(catalog);
  badScope.metrics[0].sideScope = 'everywhere';
  assert.throws(() => validateJointLimits(badScope), /sideScope/);

  const badConfidence = structuredClone(catalog);
  badConfidence.metrics[0].confidence = 'maybe';
  assert.throws(() => validateJointLimits(badConfidence), /confidence/);

  const badRange = structuredClone(catalog);
  badRange.joints.find((joint) => joint.id === 'knee').dof[0].animationGuard.hyperextensionDegMax = -1;
  assert.throws(() => validateJointLimits(badRange), /hyperextensionDegMax/);
});
