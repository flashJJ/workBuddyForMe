import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildVrmaFromMotion } from '../procedural-to-vrma.mjs';
import { toGlb } from '../bvh-to-vrma.mjs';
import { analyzeVrmaJoints } from '../analyze-vrma-joints.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');
const VRM0 = path.join(ROOT, 'apps/web/public/vrm/models/xuetuan.vrm');
const VRM1 = path.join(ROOT, 'apps/web/scripts/fixtures/vrm/VRM1_Constraint_Twist_Sample.vrm');
const PILOTS = path.resolve(HERE, '../pilots');
const BOOTH = path.join(ROOT, 'apps/web/public/motions/booth');

const MODELS = [
  ['vrm0', VRM0],
  ['vrm1', VRM1],
];

const REQUIRED_METRICS = [
  'elbow-flexion-deg',
  'knee-flexion-deg',
  'wrist-flexion-deg',
  'palm-normal',
  'hand-distance-m',
  'foot-height-m',
  'head-chest-pitch-deg',
];

function metric(report, metricId, side) {
  return report.metrics.find((item) => item.metricId === metricId && item.side === side);
}

function assertStableContract(report, { expectProvenanceWarning, calibrationRequired = 1 }) {
  assert.equal(report.summary.errors, 0);
  assert.equal(report.summary.calibrationRequired, calibrationRequired);
  if (expectProvenanceWarning) {
    assert.equal(report.summary.warnings, 1);
    const warnings = report.findings.filter((finding) => finding.severity === 'warning');
    assert.deepEqual(warnings.map((finding) => finding.ruleId), ['vrma-structure-warning']);
  } else {
    assert.equal(report.summary.warnings, 0);
  }
  for (const metricId of REQUIRED_METRICS) {
    assert.ok(
      report.metrics.some((item) => item.metricId === metricId),
      `缺少指标：${metricId}`,
    );
  }
  assert.ok(report.findings.some((finding) => finding.ruleId === 'analysis-coverage'));
  assert.ok(report.findings.some((finding) => finding.ruleId === 'palm-normal-at-peak'));
  assert.ok(report.findings.some((finding) => finding.ruleId === 'trunk-fold-deg-calibration-required'));
}

test('黄金样本：3 条原创试点双 rig 报告保持稳定契约与语义区间', { skip: !fs.existsSync(VRM0) || !fs.existsSync(VRM1) }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbfm-joint-golden-pilot-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const cases = [
    {
      id: 'wbfm-wave',
      assert: (report) => {
        const palm = metric(report, 'palm-normal', 'right');
        assert.ok(palm && palm.max[2] > 0.7, `${report.vrm.rig} wave 掌心应朝前`);
        const hand = metric(report, 'hand-height-relative-head-m', 'right');
        assert.ok(hand && hand.max > 0.15, `${report.vrm.rig} wave 手应抬过头部`);
      },
    },
    {
      id: 'wbfm-bow',
      assert: (report) => {
        const pitch = metric(report, 'head-chest-pitch-deg', 'axial');
        assert.ok(pitch && pitch.max > 25, `${report.vrm.rig} bow 头胸应前倾`);
      },
    },
    {
      id: 'wbfm-clap',
      calibrationRequired: 2,
      assert: (report) => {
        const distance = metric(report, 'hand-distance-m', 'both');
        assert.ok(distance && distance.min < 0.03, `${report.vrm.rig} clap 双手应合拢`);
        assert.equal(report.findings.some((finding) => finding.ruleId === 'semantic-unmet'), false);
        assert.ok(
          report.findings.some((finding) => finding.ruleId === 'semantic-met' && finding.metricId === 'palm-opposition'),
          `${report.vrm.rig} clap 应满足掌心相向`,
        );
        assert.ok(
          report.findings.some((finding) => finding.ruleId === 'semantic-met' && finding.metricId === 'expression-weight'),
          `${report.vrm.rig} clap 应满足 happy 表情`,
        );
        const fingers = report.findings.find(
          (finding) => finding.ruleId === 'semantic-met' && finding.metricId === 'finger-direction',
        );
        assert.ok(fingers && fingers.evidence.minY >= 0.5, `${report.vrm.rig} clap 手指应朝上（避免拇指朝下）`);
        const thumb = report.findings.find(
          (finding) => finding.ruleId === 'semantic-met' && finding.metricId === 'thumb-direction',
        );
        assert.ok(thumb && thumb.evidence.minY >= 0.2, `${report.vrm.rig} clap 拇指不应朝下`);
        const order = report.findings.find(
          (finding) => finding.ruleId === 'semantic-met' && finding.metricId === 'hand-order',
        );
        assert.ok(order && order.evidence.minOrder >= 0.2, `${report.vrm.rig} clap 双手不应越过中心`);
        const happy = metric(report, 'expression-weight', 'happy');
        assert.ok(happy && happy.max >= 0.6, `${report.vrm.rig} clap happy 权重应达标`);
      },
    },
  ];

  for (const testCase of cases) {
    const motion = JSON.parse(fs.readFileSync(path.join(PILOTS, `pilot-${testCase.id.replace('wbfm-', '')}.json`), 'utf8'));
    const { json, bin } = buildVrmaFromMotion(motion);
    const vrmaFile = path.join(dir, `${testCase.id}.vrma`);
    fs.writeFileSync(vrmaFile, toGlb(json, bin));
    for (const [expectedRig, modelFile] of MODELS) {
      const report = await analyzeVrmaJoints({ vrmFile: modelFile, vrmaFile, sampleFps: 30 });
      assert.equal(report.vrm.rig, expectedRig);
      assertStableContract(report, {
        expectProvenanceWarning: false,
        calibrationRequired: testCase.calibrationRequired ?? 1,
      });
      testCase.assert(report);
    }
  }
});

test('黄金样本：3 条 BOOTH CC0 样本双 rig 报告保持稳定契约', { skip: !fs.existsSync(VRM0) || !fs.existsSync(VRM1) }, async () => {
  const cases = [
    {
      file: 'r2_926_wave.vrma',
      assert: (report) => {
        const palm = metric(report, 'palm-normal', 'right');
        assert.ok(palm && palm.max[2] > 0.9, `${report.vrm.rig} booth wave 掌心应朝前`);
      },
    },
    {
      file: 'r2_926_bow.vrma',
      assert: (report) => {
        const pitch = metric(report, 'head-chest-pitch-deg', 'axial');
        assert.ok(pitch && pitch.max > 25, `${report.vrm.rig} booth bow 头胸应前倾`);
      },
    },
    {
      file: 'r2_926_clap.vrma',
      assert: (report) => {
        const distance = metric(report, 'hand-distance-m', 'both');
        assert.ok(distance && distance.min < 0.2, `${report.vrm.rig} booth clap 双手应合拢`);
      },
    },
  ];

  for (const testCase of cases) {
    const vrmaFile = path.join(BOOTH, testCase.file);
    if (!fs.existsSync(vrmaFile)) continue;
    for (const [expectedRig, modelFile] of MODELS) {
      const report = await analyzeVrmaJoints({ vrmFile: modelFile, vrmaFile, sampleFps: 30 });
      assert.equal(report.vrm.rig, expectedRig);
      assertStableContract(report, { expectProvenanceWarning: true });
      testCase.assert(report);
    }
  }
});
