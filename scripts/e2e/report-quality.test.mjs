import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { analyzeResults, renderMarkdown } from './report-quality.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(DIR, 'report-quality.mjs');

function sampleReport() {
  return {
    stats: { expected: 1, unexpected: 2, flaky: 1, skipped: 1 },
    suites: [
      {
        title: 'a.spec.ts',
        file: 'a.spec.ts',
        specs: [
          {
            title: '首次通过',
            tests: [{ status: 'expected', projectName: 'chromium', results: [{ status: 'passed' }] }],
          },
          {
            title: '重试后通过',
            tests: [
              {
                status: 'flaky',
                projectName: 'chromium',
                results: [
                  { status: 'failed', error: { message: 'Timeout\n    at line 1' } },
                  { status: 'passed', retry: 1 },
                ],
              },
            ],
          },
        ],
        suites: [
          {
            title: '分组 describe',
            specs: [
              {
                title: '失败用例',
                tests: [
                  {
                    status: 'unexpected',
                    results: [
                      { status: 'failed', error: { message: 'expect failed' } },
                      { status: 'failed', error: { message: 'expect failed again' } },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
      {
        title: 'b.spec.ts',
        file: 'b.spec.ts',
        specs: [
          { title: '跳过用例', tests: [{ status: 'skipped', results: [] }] },
          {
            title: '另一失败',
            tests: [{ status: 'unexpected', results: [{ status: 'timedOut', error: { message: 'T' } }] }],
          },
        ],
      },
    ],
  };
}

test('analyzeResults：flaky 率/失败 Top/重试次数/嵌套 describe 路径', () => {
  const analysis = analyzeResults(sampleReport());
  assert.deepEqual(analysis.totals, {
    total: 5,
    executed: 4,
    expected: 1,
    flaky: 1,
    unexpected: 2,
    skipped: 1,
    other: 0,
    flakyRate: 25,
    retries: 2,
  });
  assert.deepEqual(analysis.failures, [
    { file: 'a.spec.ts', count: 1 },
    { file: 'b.spec.ts', count: 1 },
  ]);
  assert.equal(analysis.flakyTests.length, 1);
  assert.equal(analysis.flakyTests[0].file, 'a.spec.ts');
  assert.match(analysis.flakyTests[0].title, /重试后通过/);
  assert.equal(analysis.flakyTests[0].attempts, 2);
  assert.match(analysis.flakyTests[0].error, /^Timeout/);

  const markdown = renderMarkdown(analysis, 'apps/web/test-results/results.json');
  assert.match(markdown, /## E2E 质量摘要/);
  assert.match(markdown, /\| 重试后通过（flaky） \| 1（25%） \|/);
  assert.match(markdown, /\| 额外重试次数 \| 2 \|/);
  assert.match(markdown, /\| a\.spec\.ts \| 1 \|/);
  assert.match(markdown, /### Flaky 用例/);
});

test('analyzeResults：无失败/无 flaky 时给出明确空态', () => {
  const analysis = analyzeResults({
    suites: [
      {
        title: 'ok.spec.ts',
        file: 'ok.spec.ts',
        specs: [{ title: '通过', tests: [{ status: 'expected', results: [{ status: 'passed' }] }] }],
      },
    ],
  });
  assert.equal(analysis.totals.flakyRate, 0);
  assert.equal(analysis.totals.retries, 0);
  assert.deepEqual(analysis.failures, []);
  assert.deepEqual(analysis.flakyTests, []);
  const markdown = renderMarkdown(analysis, 'results.json');
  assert.match(markdown, /无失败用例。/);
  assert.match(markdown, /无重试后通过的用例。/);
});

test('CLI：写入 GITHUB_STEP_SUMMARY 与 e2e-quality.json', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbfm-e2e-quality-'));
  try {
    const resultsPath = path.join(dir, 'results.json');
    const summaryPath = path.join(dir, 'summary.md');
    const jsonOut = path.join(dir, 'quality.json');
    fs.writeFileSync(resultsPath, JSON.stringify(sampleReport()), 'utf8');
    const result = spawnSync(
      process.execPath,
      [SCRIPT, resultsPath, '--json-out', jsonOut, '--scope', 'smoke'],
      {
      encoding: 'utf8',
      env: { ...process.env, GITHUB_STEP_SUMMARY: summaryPath },
      },
    );
    assert.equal(result.status, 0, result.stderr);
    const summary = fs.readFileSync(summaryPath, 'utf8');
    assert.match(summary, /## E2E 质量摘要/);
    assert.match(summary, /## E2E 质量摘要（Playwright，ENG-04 · smoke）/);
    assert.match(summary, /重试后通过（flaky） \| 1（25%）/);
    assert.match(summary, /\| 失败（unexpected） \| 2 \|/);
    const quality = JSON.parse(fs.readFileSync(jsonOut, 'utf8'));
    assert.equal(quality.scope, 'smoke');
    assert.equal(quality.totals.flaky, 1);
    assert.equal(quality.totals.unexpected, 2);
    assert.equal(quality.failuresBySpec.length, 2);
    assert.match(result.stdout, /E2E 质量摘要已写入 Job Summary/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI：报告缺失或无法解析时安全跳过（exit 0）并给出说明', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbfm-e2e-quality-missing-'));
  try {
    const summaryPath = path.join(dir, 'summary.md');
    const missing = spawnSync(
      process.execPath,
      [SCRIPT, path.join(dir, 'nope.json')],
      { encoding: 'utf8', env: { ...process.env, GITHUB_STEP_SUMMARY: summaryPath } },
    );
    assert.equal(missing.status, 0);
    assert.match(missing.stdout, /未找到 Playwright JSON 报告/);
    const missingSummary = fs.readFileSync(summaryPath, 'utf8');
    assert.match(missingSummary, /未找到 Playwright JSON 报告/);

    const badPath = path.join(dir, 'bad.json');
    fs.writeFileSync(badPath, '{not json', 'utf8');
    const bad = spawnSync(process.execPath, [SCRIPT, badPath], {
      encoding: 'utf8',
      env: { ...process.env, GITHUB_STEP_SUMMARY: path.join(dir, 'bad-summary.md') },
    });
    assert.equal(bad.status, 0);
    assert.match(bad.stderr, /无法解析 Playwright JSON 报告/);
    assert.match(fs.readFileSync(path.join(dir, 'bad-summary.md'), 'utf8'), /无法解析/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
