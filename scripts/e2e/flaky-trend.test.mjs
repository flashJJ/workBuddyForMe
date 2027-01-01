import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  findQualityFiles,
  normalizeQuality,
  renderTrendMarkdown,
  summarizeTrend,
} from './flaky-trend.mjs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'flaky-trend.mjs');

const quality = (overrides = {}) => ({
  generatedAt: '2027-01-01T22:11:38.229Z',
  scope: 'full',
  totals: {
    total: 198,
    executed: 195,
    expected: 195,
    flaky: 0,
    unexpected: 0,
    skipped: 3,
    flakyRate: 0,
    retries: 0,
    ...overrides,
  },
});

test('normalizeQuality：缺字段/非法值安全归零，保留趋势列', () => {
  const entry = normalizeQuality(quality({ flaky: 2, flakyRate: 1.026, retries: 2 }), {
    runId: 123,
    headSha: 'abcdef1234567',
  });
  assert.equal(entry.total, 198);
  assert.equal(entry.executed, 195);
  assert.equal(entry.flaky, 2);
  assert.equal(entry.flakyRate, 1.03);
  assert.equal(entry.retries, 2);
  assert.equal(entry.runId, 123);
  assert.equal(normalizeQuality(null), null);
  assert.equal(normalizeQuality({}).total, 0);
});

test('summarizeTrend：稳定 / 有 flaky / 存在失败 / 空报告四态', () => {
  const stable = normalizeQuality(quality());
  assert.equal(summarizeTrend([stable]).status, 'stable');
  const flaky = normalizeQuality(quality({ flaky: 2, retries: 2, flakyRate: 1.03 }));
  const withFlaky = summarizeTrend([stable, flaky]);
  assert.equal(withFlaky.status, 'flaky');
  assert.equal(withFlaky.flaky, 2);
  assert.equal(withFlaky.runs, 2);
  assert.equal(withFlaky.executed, 390);
  assert.equal(summarizeTrend([normalizeQuality(quality({ unexpected: 1 }))]).status, 'unexpected');
  assert.equal(summarizeTrend([]).status, 'empty');
});

test('renderTrendMarkdown：表头/本次与历史行/汇总结论/只读说明', () => {
  const current = normalizeQuality(quality());
  const historical = normalizeQuality(quality({ flaky: 1, retries: 1, flakyRate: 0.51 }), {
    runId: 53202013409,
    headSha: '0dc003329aaaa',
    createdAt: '2027-01-01T21:25:37Z',
  });
  const md = renderTrendMarkdown([current, historical], { note: '历史 artifact：已读取 1 次 nightly' });
  assert.match(md, /### E2E flaky 趋势（ENG-04，nightly 全量）/);
  assert.match(md, /> 历史 artifact：已读取 1 次 nightly/);
  assert.match(md, /\| 2027-01-01 22:11:38Z \| 本次 \| full \| 198 \| 195 \| 195 \| 0 \| 0 \| 3 \| 0 \| 0% \|/);
  assert.match(md, /\| #53202013409 0dc0033 \| full \| 198 \| 195 \| 195 \| 1 \| 0 \| 3 \| 1 \| 0\.51% \|/);
  assert.match(md, /\*\*最近 2 次汇总\*\*：执行 390 例，flaky 1，失败 0，额外重试 1，flaky 率均值 0\.26% → 有 flaky\/重试/);
  assert.match(md, /只读趋势/);
  assert.match(renderTrendMarkdown([]), /暂无可用报告/);
});

test('findQualityFiles：递归查找 artifact 内 e2e-quality.json', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbfm-flaky-trend-test-'));
  fs.mkdirSync(path.join(dir, 'test-results'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'test-results', 'e2e-quality.json'), '{}', 'utf8');
  fs.writeFileSync(path.join(dir, 'other.json'), '{}', 'utf8');
  const found = findQualityFiles(dir);
  assert.equal(found.length, 1);
  assert.match(found[0].replaceAll('\\', '/'), /test-results\/e2e-quality\.json$/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('CLI：--current + --no-gh 渲染本次趋势；缺失报告安全输出暂无可用报告；--json-out 写入历史', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbfm-flaky-cli-'));
  const current = path.join(dir, 'e2e-quality.json');
  fs.writeFileSync(current, JSON.stringify(quality()), 'utf8');
  const ok = spawnSync(process.execPath, [SCRIPT, '--current', current, '--no-gh'], {
    encoding: 'utf8',
  });
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /本次/);
  assert.match(ok.stdout, /稳定（0 flaky \/ 0 失败 \/ 0 重试）/);
  const jsonOut = path.join(dir, 'trend.json');
  const withJson = spawnSync(
    process.execPath,
    [SCRIPT, '--current', current, '--no-gh', '--json-out', jsonOut],
    { encoding: 'utf8' },
  );
  assert.equal(withJson.status, 0, withJson.stderr);
  assert.equal(JSON.parse(fs.readFileSync(jsonOut, 'utf8')).entries.length, 1);
  const missing = spawnSync(
    process.execPath,
    [SCRIPT, '--current', path.join(dir, 'missing.json'), '--no-gh'],
    { encoding: 'utf8' },
  );
  assert.equal(missing.status, 0);
  assert.match(missing.stdout, /暂无可用报告/);
  fs.rmSync(dir, { recursive: true, force: true });
});
