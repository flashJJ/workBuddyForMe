import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildVrmaFromMotion } from '../procedural-to-vrma.mjs';
import { toGlb } from '../bvh-to-vrma.mjs';
import { analyzeVrmaJoints } from '../analyze-vrma-joints.mjs';
import { formatMarkdownSummary } from '../analysis/report-model.mjs';
import { buildSemanticFindings } from '../analysis/rules-semantic.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');
const VRM0 = path.join(ROOT, 'apps/web/public/vrm/models/xuetuan.vrm');
const VRM1 = path.join(ROOT, 'apps/web/scripts/fixtures/vrm/VRM1_Constraint_Twist_Sample.vrm');
const PILOT_CLAP = path.resolve(HERE, '../pilots/pilot-clap.json');
const LEGACY_CLAP = path.resolve(HERE, 'fixtures/clap-legacy-wrong-palms.json');

const CLAP_SEMANTIC = {
  intent: 'clap-approval',
  contact: { parts: ['leftHand', 'rightHand'], axis: 'palm-to-palm', height: 'chest', maxDistanceM: 0.05 },
  palmRelation: 'opposed',
  emotion: { preset: 'happy', minWeight: 0.6 },
  rhythm: { cycles: 2, periodMs: 500 },
  visibleOutcome: '双手在胸前掌心相向合拢两次，表情开心',
};

function writeTempVrma(motion, prefix = 'wbfm-semantic-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const file = path.join(dir, 'motion.vrma');
  const { json, bin } = buildVrmaFromMotion(motion);
  fs.writeFileSync(file, toGlb(json, bin));
  return { dir, file };
}

test('旧版鼓掌被语义探针判伪：掌心不相对且无开心表情', { skip: !fs.existsSync(VRM0) || !fs.existsSync(VRM1) }, async (t) => {
  const motion = JSON.parse(fs.readFileSync(LEGACY_CLAP, 'utf8'));
  const { dir, file } = writeTempVrma({ ...motion, semantic: CLAP_SEMANTIC });
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  for (const modelFile of [VRM0, VRM1]) {
    const report = await analyzeVrmaJoints({ vrmFile: modelFile, vrmaFile: file, sampleFps: 30, generatedAt: '2026-12-23T00:00:00.000Z' });
    assert.equal(report.summary.errors, 0);
    const unmet = report.findings.filter((finding) => finding.ruleId === 'semantic-unmet');
    const palm = unmet.find((finding) => finding.metricId === 'palm-opposition');
    assert.ok(palm, '旧 clap 应报 palm-opposition unmet');
    assert.ok(palm.evidence.alignment < 0.7, `对齐度应不足：${palm.evidence.alignment}`);
    const emotion = unmet.find((finding) => finding.metricId === 'expression-weight');
    assert.ok(emotion, '旧 clap 应报 expression-weight unmet');
    assert.equal(emotion.evidence.max, 0);
    const heightProbe = report.findings.find((finding) => finding.metricId === 'hand-contact-height-m');
    assert.ok(heightProbe && heightProbe.calibrationRequired === true);
    const distance = report.findings.find((finding) => finding.ruleId === 'semantic-met' && finding.metricId === 'hand-distance-m');
    assert.ok(distance, '旧 clap 手距本身应满足接触阈值（证明仅靠手距会漏检）');
    assert.match(formatMarkdownSummary(report), /semantic-unmet/);
  }
});

test('新版鼓掌双 rig 语义通过且 expectations 全 met', { skip: !fs.existsSync(VRM0) || !fs.existsSync(VRM1) }, async (t) => {
  const motion = JSON.parse(fs.readFileSync(PILOT_CLAP, 'utf8'));
  const { dir, file } = writeTempVrma(motion);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  for (const modelFile of [VRM0, VRM1]) {
    const report = await analyzeVrmaJoints({ vrmFile: modelFile, vrmaFile: file, sampleFps: 30, generatedAt: '2026-12-23T00:00:00.000Z' });
    assert.equal(report.summary.errors, 0);
    assert.equal(report.findings.some((finding) => finding.ruleId === 'semantic-unmet'), false);
    assert.equal(report.findings.some((finding) => finding.ruleId === 'expectation-unmet'), false);
    assert.ok(report.findings.some((finding) => finding.ruleId === 'semantic-met' && finding.metricId === 'palm-opposition'));
    assert.ok(report.findings.some((finding) => finding.ruleId === 'semantic-met' && finding.metricId === 'expression-weight'));
    const fingers = report.findings.find((finding) => finding.ruleId === 'semantic-met' && finding.metricId === 'finger-direction');
    assert.ok(fingers && fingers.evidence.minY >= 0.5, '新版鼓掌手指应朝上');
  }
});

test('表情轨道可被无头采样并输出 semantic-met 与指标汇总', { skip: !fs.existsSync(VRM0) }, async (t) => {
  const motion = {
    id: 'test.smile',
    origin: 'self-authored',
    license: 'CC0-1.0',
    author: 'test',
    durationMs: 600,
    fps: 30,
    tracks: { head: [{ at: 0, rotation: [0, 0, 0] }] },
    expressions: { happy: [{ at: 0, value: 0 }, { at: 300, value: 0.7 }, { at: 600, value: 0 }] },
    semantic: {
      intent: 'nod-smile',
      palmRelation: 'any',
      emotion: { preset: 'happy', minWeight: 0.6 },
      visibleOutcome: '微笑点头',
    },
  };
  const { dir, file } = writeTempVrma(motion);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const report = await analyzeVrmaJoints({ vrmFile: VRM0, vrmaFile: file, sampleFps: 30, generatedAt: '2026-12-23T00:00:00.000Z' });
  assert.equal(report.summary.errors, 0);
  const met = report.findings.find((finding) => finding.ruleId === 'semantic-met' && finding.metricId === 'expression-weight');
  assert.ok(met, '应输出 expression-weight semantic-met');
  assert.ok(Math.abs(met.evidence.max - 0.7) < 1e-6);
  assert.equal(met.side, 'happy');
  assert.equal(report.findings.some((finding) => finding.ruleId === 'semantic-unmet'), false);

  const metric = report.metrics.find((item) => item.metricId === 'expression-weight' && item.side === 'happy');
  assert.ok(metric, '缺少 expression-weight 指标汇总');
  assert.ok(Math.abs(metric.max - 0.7) < 1e-6);
  assert.equal(metric.min, 0);
});

test('语义防埋雷：双手穿插、拇指朝下与未支持语义组合显式告警', () => {
  const baseSemantic = {
    intent: 'clap-approval',
    contact: { parts: ['leftHand', 'rightHand'], axis: 'palm-to-palm', height: 'chest', fingers: 'up', maxDistanceM: 0.03 },
    palmRelation: 'opposed',
    visibleOutcome: '胸前掌心相向合拢',
  };
  const baseMetrics = {
    handDistanceM: 0.01,
    palmOpposition: { dot: -0.95, alignment: 0.95 },
    fingerDirection: { left: [0, 0.9, 0.3], right: [0, 0.9, 0.3] },
    thumbDirection: { left: [0.3, 0.8, -0.2], right: [0.3, 0.8, -0.2] },
    handAxisOrder: 0.95,
    expressionWeights: {},
  };
  const mk = (metrics) => [{ timeSec: 0.5, metrics: { ...baseMetrics, ...metrics } }];

  const crossed = buildSemanticFindings({ samples: mk({ handAxisOrder: -0.8 }), semantic: baseSemantic });
  assert.ok(crossed.some((f) => f.ruleId === 'semantic-unmet' && f.metricId === 'hand-order'), '双手越过中心应报 hand-order unmet');

  const thumbDown = buildSemanticFindings({
    samples: mk({ thumbDirection: { left: [0.2, -0.8, 0.4], right: [0.2, -0.8, 0.4] } }),
    semantic: baseSemantic,
  });
  assert.ok(thumbDown.some((f) => f.ruleId === 'semantic-unmet' && f.metricId === 'thumb-direction'), '拇指朝下应报 thumb-direction unmet');

  const unsupportedContact = buildSemanticFindings({
    samples: mk({}),
    semantic: {
      ...baseSemantic,
      contact: { parts: ['rightHand', 'chest'], axis: 'hand-to-chest', height: 'chest', fingers: 'up' },
    },
  });
  const probes = unsupportedContact.filter((f) => f.ruleId === 'semantic-probe');
  assert.ok(probes.some((f) => /接触部位/.test(f.message) && f.calibrationRequired === true));
  assert.ok(probes.some((f) => /接触轴/.test(f.message) && f.calibrationRequired === true));

  const unsupportedRelation = buildSemanticFindings({
    samples: mk({}),
    semantic: { ...baseSemantic, palmRelation: 'sideways' },
  });
  assert.ok(unsupportedRelation.some((f) => f.ruleId === 'semantic-probe' && /palmRelation/.test(f.message)));
});

test('expectations 支持语义指标与接触周期', { skip: !fs.existsSync(VRM0) }, async (t) => {
  const motion = {
    id: 'test.semantic-expectations',
    origin: 'self-authored',
    license: 'CC0-1.0',
    author: 'test',
    durationMs: 600,
    fps: 30,
    tracks: { head: [{ at: 0, rotation: [0, 0, 0] }] },
    expressions: { happy: [{ at: 0, value: 0.7 }] },
    expectations: [
      { metric: 'expression-weight', side: 'happy', op: '>=', value: 0.6 },
      { metric: 'expression-weight', side: 'happy', op: '>=', value: 0.9 },
      { metric: 'contact-cycle-count', op: '>=', value: 1, threshold: 0.05 },
      { metric: 'palm-opposition-alignment', op: '>=', value: 0.7 },
    ],
  };
  const { dir, file } = writeTempVrma(motion);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const report = await analyzeVrmaJoints({ vrmFile: VRM0, vrmaFile: file, sampleFps: 30, generatedAt: '2026-12-23T00:00:00.000Z' });
  const met = report.findings.filter((finding) => finding.ruleId === 'expectation-met').map((finding) => finding.metricId);
  const unmet = report.findings.filter((finding) => finding.ruleId === 'expectation-unmet').map((finding) => finding.metricId);
  assert.ok(met.includes('expression-weight'));
  assert.ok(unmet.includes('expression-weight'));
  assert.ok(unmet.includes('contact-cycle-count'));
  assert.ok(unmet.includes('palm-opposition'));
});
