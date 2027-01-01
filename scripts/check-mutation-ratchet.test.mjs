import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeMutationScore, evaluateMutationRatchet } from './check-mutation-ratchet.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const reportOf = (files) => ({
  files: Object.fromEntries(
    Object.entries(files).map(([path, mutants]) => [path, { mutants }]),
  ),
});

test('computeMutationScore：Ignored/CompileError 不计入有效，Timeout 计入击杀', () => {
  const summary = computeMutationScore(
    reportOf({
      'a.ts': [
        { status: 'Killed' },
        { status: 'Timeout' },
        { status: 'Survived' },
        { status: 'NoCoverage' },
        { status: 'Ignored' },
        { status: 'CompileError' },
      ],
    }),
  );
  assert.deepEqual(
    {
      total: summary.total,
      valid: summary.valid,
      detected: summary.detected,
      survived: summary.survived,
      noCoverage: summary.noCoverage,
      score: summary.score,
    },
    { total: 6, valid: 4, detected: 2, survived: 1, noCoverage: 1, score: 50 },
  );
  assert.equal(summary.files[0].path, 'a.ts');
  assert.equal(summary.files[0].score, 50);
});

test('computeMutationScore：无有效变异体得 0 分；全部无效的文件分与汇总脚本一致记 100', () => {
  const empty = computeMutationScore(reportOf({ 'a.ts': [{ status: 'Ignored' }] }));
  assert.equal(empty.valid, 0);
  assert.equal(empty.score, 0);
  assert.equal(empty.files[0].score, 100);
  assert.equal(computeMutationScore({}).score, 0);
});

test('evaluateMutationRatchet：等于基线通过，低于基线失败并给出下降幅度', () => {
  const atBaseline = computeMutationScore(
    reportOf({ 'a.ts': Array.from({ length: 10 }, (_, i) => ({ status: i < 7 ? 'Killed' : 'Survived' })) }),
  );
  assert.equal(atBaseline.score, 70);
  assert.equal(evaluateMutationRatchet(atBaseline, { score: 70 }).ok, true);
  const higher = evaluateMutationRatchet(atBaseline, { score: 68.7 });
  assert.equal(higher.ok, true);
  assert.equal(higher.delta, 1.3);
  const dropped = evaluateMutationRatchet(
    computeMutationScore(
      reportOf({ 'a.ts': Array.from({ length: 10 }, (_, i) => ({ status: i < 6 ? 'Killed' : 'Survived' })) }),
    ),
    { score: 70 },
  );
  assert.equal(dropped.ok, false);
  assert.equal(dropped.delta, -10);
  assert.match(dropped.reason, /下降 10\.0 个百分点/);
});

test('evaluateMutationRatchet：基线非法或报告零有效体均失败', () => {
  const valid = computeMutationScore(reportOf({ 'a.ts': [{ status: 'Killed' }] }));
  assert.equal(evaluateMutationRatchet(valid, {}).ok, false);
  assert.equal(evaluateMutationRatchet(valid, { score: 150 }).ok, false);
  assert.equal(evaluateMutationRatchet(valid, { score: 'oops' }).ok, false);
  assert.equal(evaluateMutationRatchet(computeMutationScore({}), { score: 68.7 }).ok, false);
});

test('仓库基线：实测 68.7%、486 有效 / 334 击杀，覆盖 6 个可靠性域文件', () => {
  const baseline = JSON.parse(readFileSync(join(ROOT, 'scripts', '.mutation-baseline.json'), 'utf8'));
  assert.ok(baseline.score >= 68.7, 'ratchet 基线只增不减');
  assert.equal(baseline.measured.valid, 486);
  assert.equal(baseline.measured.detected, 334);
  assert.equal(baseline.mutatedFiles.length, 6);
  assert.ok(baseline.mutatedFiles.every((path) => path.startsWith('packages/core/src/flow/reliability/')));
});
