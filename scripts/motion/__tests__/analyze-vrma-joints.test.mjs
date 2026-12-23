import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { buildVrmaFromMotion } from '../procedural-to-vrma.mjs';
import { toGlb } from '../bvh-to-vrma.mjs';
import { analyzeVrmaJoints } from '../analyze-vrma-joints.mjs';
import { formatMarkdownSummary, sha256Buffer } from '../analysis/report-model.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');
const VRM0 = path.join(ROOT, 'apps/web/public/vrm/models/xuetuan.vrm');
const VRM1 = path.join(ROOT, 'apps/web/scripts/fixtures/vrm/VRM1_Constraint_Twist_Sample.vrm');
const PILOT_WAVE = path.resolve(HERE, '../pilots/pilot-wave.json');
const CLI = path.resolve(HERE, '../analyze-vrma-joints.mjs');

function writeTempVrma(motion, prefix = 'wbfm-joint-analysis-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const file = path.join(dir, 'motion.vrma');
  const { json, bin } = buildVrmaFromMotion(motion);
  const buffer = toGlb(json, bin);
  fs.writeFileSync(file, buffer);
  return { dir, file, buffer };
}

test('分析器对原创 wave 在 VRM0/VRM1 上生成报告契约', { skip: !fs.existsSync(VRM0) || !fs.existsSync(VRM1) }, async (t) => {
  const motion = JSON.parse(fs.readFileSync(PILOT_WAVE, 'utf8'));
  const { dir, file, buffer } = writeTempVrma(motion);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  for (const [modelFile, expectedRig] of [[VRM0, 'vrm0'], [VRM1, 'vrm1']]) {
    const report = await analyzeVrmaJoints({
      vrmFile: modelFile,
      vrmaFile: file,
      sampleFps: 30,
      generatedAt: '2026-12-23T00:00:00.000Z',
    });

    assert.equal(report.schemaVersion, 'wbfm-joint-analysis/v0.1.0');
    assert.equal(report.vrm.rig, expectedRig);
    assert.match(report.vrm.sha256, /^[0-9a-f]{64}$/);
    assert.equal(report.vrma.sha256, sha256Buffer(buffer));
    assert.equal(report.vrma.durationSec, 1.6);
    assert.equal(report.vrma.sampleFps, 30);
    assert.equal(report.summary.samples, 49);
    assert.equal(report.summary.errors, 0);
    assert.ok(report.summary.infos > 0);

    assert.ok(Array.isArray(report.metrics));
    const elbow = report.metrics.find((metric) => metric.metricId === 'elbow-flexion-deg' && metric.side === 'right');
    assert.ok(elbow, '缺少右肘指标汇总');
    assert.ok(Number.isFinite(elbow.min) && Number.isFinite(elbow.max) && Number.isFinite(elbow.p50));
    const palm = report.metrics.find((metric) => metric.metricId === 'palm-normal' && metric.side === 'right');
    assert.ok(palm && Array.isArray(palm.max), '缺少右掌法线汇总');

    for (const finding of report.findings) {
      assert.ok(typeof finding.ruleId === 'string' && finding.ruleId);
      assert.ok(['error', 'warning', 'info'].includes(finding.severity));
      assert.ok(['low', 'medium', 'high'].includes(finding.confidence));
      assert.ok(typeof finding.message === 'string' && finding.message);
      assert.ok(finding.evidence && typeof finding.evidence === 'object');
      assert.equal(typeof finding.calibrationRequired, 'boolean');
    }
    assert.ok(report.findings.some((finding) => finding.ruleId === 'analysis-coverage'));
    assert.ok(report.findings.some((finding) => finding.ruleId === 'palm-normal-at-peak'));
    assert.ok(report.findings.some((finding) => finding.ruleId === 'hand-height-peak' && finding.side === 'right'));

    const markdown = formatMarkdownSummary(report);
    assert.match(markdown, /# VRMA 关节分析报告/);
    assert.match(markdown, /elbow-flexion-deg/);
    assert.match(markdown, /palm-normal-at-peak/);
  }
});

test('源动作 expectations 生成 met/unmet/ignored findings', { skip: !fs.existsSync(VRM0) }, async (t) => {
  const motion = {
    id: 'test.expectations',
    origin: 'self-authored',
    license: 'CC0-1.0',
    author: 'test',
    durationMs: 400,
    fps: 30,
    tracks: { head: [{ at: 0, rotation: [0, 0, 0] }] },
    expectations: [
      { metric: 'hand-distance', op: '>=', value: 0.1 },
      { metric: 'hand-distance', op: '<=', value: 0.01 },
      { metric: 'trunk-fold-deg', op: '<=', value: 80 },
      { metric: 'palm-normal-z', op: '>=', value: 0.7 },
    ],
  };
  const { dir, file } = writeTempVrma(motion, 'wbfm-joint-expectations-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const report = await analyzeVrmaJoints({ vrmFile: VRM0, vrmaFile: file, sampleFps: 30, generatedAt: '2026-12-23T00:00:00.000Z' });
  assert.equal(report.summary.errors, 0);
  assert.equal(report.summary.warnings, 1);

  const met = report.findings.filter((finding) => finding.ruleId === 'expectation-met');
  assert.equal(met.length, 1);
  assert.equal(met[0].metricId, 'hand-distance-m');
  assert.equal(met[0].severity, 'info');
  assert.equal(met[0].calibrationRequired, false);
  assert.equal(met[0].evidence.aggregate, 'min');

  const unmet = report.findings.filter((finding) => finding.ruleId === 'expectation-unmet');
  assert.equal(unmet.length, 1);
  assert.equal(unmet[0].severity, 'warning');
  assert.equal(unmet[0].confidence, 'high');
  assert.ok(unmet[0].evidence.actual > 0.01);

  const ignored = report.findings.filter((finding) => finding.ruleId === 'expectation-ignored');
  assert.equal(ignored.length, 2);
  assert.ok(ignored.every((finding) => finding.severity === 'info' && finding.calibrationRequired === true));
  assert.ok(ignored.some((finding) => finding.metricId === 'trunk-fold-deg'));
  assert.ok(ignored.some((finding) => finding.metricId === 'palm-normal-z'));

  const markdown = formatMarkdownSummary(report);
  assert.match(markdown, /expectation-unmet/);
  assert.match(markdown, /expectation-ignored/);
});

test('分析器对损坏 VRMA 返回错误报告而不是崩溃', { skip: !fs.existsSync(VRM0) }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbfm-joint-analysis-bad-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bad = path.join(dir, 'bad.vrma');
  fs.writeFileSync(bad, Buffer.from('not a glb'));

  const report = await analyzeVrmaJoints({ vrmFile: VRM0, vrmaFile: bad, generatedAt: '2026-12-23T00:00:00.000Z' });
  assert.ok(report.summary.errors > 0);
  assert.equal(report.summary.samples, 0);
  assert.ok(report.findings.some((finding) => finding.severity === 'error' && finding.ruleId === 'vrma-structure'));
  assert.ok(report.findings.some((finding) => finding.severity === 'error' && finding.ruleId === 'vrm-or-vrma-load'));
});

test('CLI 缺参数退出 2，--help 退出 0', () => {
  const noArgs = spawnSync(process.execPath, [CLI], { encoding: 'utf8' });
  assert.equal(noArgs.status, 2);
  assert.match(noArgs.stderr, /用法/);

  const help = spawnSync(process.execPath, [CLI, '--help'], { encoding: 'utf8' });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /用法/);
});

test('CLI 输出 JSON 与 Markdown 报告文件', { skip: !fs.existsSync(VRM0) }, (t) => {
  const motion = JSON.parse(fs.readFileSync(PILOT_WAVE, 'utf8'));
  const { dir, file } = writeTempVrma(motion, 'wbfm-joint-analysis-cli-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const jsonOut = path.join(dir, 'out', 'report.json');
  const mdOut = path.join(dir, 'out', 'report.md');

  const result = spawnSync(
    process.execPath,
    [CLI, '--vrm', VRM0, '--vrma', file, '--json', jsonOut, '--markdown', mdOut],
    { encoding: 'utf8' },
  );
  assert.equal(result.status, 0, result.stderr);
  const parsed = JSON.parse(fs.readFileSync(jsonOut, 'utf8'));
  assert.equal(parsed.schemaVersion, 'wbfm-joint-analysis/v0.1.0');
  assert.equal(parsed.summary.samples, 49);
  assert.match(fs.readFileSync(mdOut, 'utf8'), /VRMA 关节分析报告/);
});
