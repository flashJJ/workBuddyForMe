#!/usr/bin/env node
/**
 * v7.70 ENG-04：E2E 质量摘要（Playwright JSON 报告 → flaky 率 / 失败 Top / 重试次数）。
 *
 * 背景：CI 的 Playwright `retries: 2` 会把偶发失败静默吸收；旧的 summarize-failures 只在失败时读 junit
 * 列失败清单，没有 flaky 率与重试次数，也没有成功轮次的趋势数据。本脚本每次 E2E 后读取
 * `apps/web/test-results/results.json`（playwright.config.ts 的 json reporter），写出：
 * - GitHub Job Summary（Markdown 表：总数/首次通过/重试后通过 flaky/失败/跳过/额外重试次数 + 失败 Top + flaky 用例）；
 * - 报告旁的 `e2e-quality.json`（机器可读，便于后续入库趋势/发布记录引用）。
 * 无报告（E2E 未执行到用例阶段）或报告无法解析时输出说明并 exit 0（只读报告，不阻断 E2E 失败归因）。
 *
 * 用法：node scripts/e2e/report-quality.mjs [results.json] [--json-out <file>] [--no-json]
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DEFAULT_REPORT = join(ROOT, 'apps', 'web', 'test-results', 'results.json');

function firstErrorLine(result) {
  const message = result?.error?.message ?? result?.errors?.[0]?.message ?? '';
  const line =
    String(message)
      .split('\n')
      .map((part) => part.trim())
      .find(Boolean) ?? '';
  return line.length > 180 ? `${line.slice(0, 180)}…` : line;
}

/** 纯函数：从 Playwright JSON 报告计算质量指标。 */
export function analyzeResults(report) {
  const items = [];
  const walk = (suite, inheritedFile, titles) => {
    const suiteFile = suite.file ?? inheritedFile ?? '';
    const path = [...titles];
    if (suite.title && suite.title !== suiteFile) path.push(suite.title);
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests ?? []) {
        const results = Array.isArray(test.results) ? test.results : [];
        const attempts = results.length;
        const lastStatus = results.at(-1)?.status;
        const status =
          test.status ??
          (lastStatus === 'passed' ? 'expected' : lastStatus === 'skipped' ? 'skipped' : 'unknown');
        const firstFailed = results.find((r) => r.status !== 'passed' && r.status !== 'skipped');
        items.push({
          file: suiteFile,
          title: [...path, spec.title ?? ''].filter(Boolean).join(' › '),
          project: test.projectName ?? '',
          status,
          attempts,
          retries: Math.max(0, attempts - 1),
          error:
            status === 'unexpected' || status === 'flaky'
              ? firstErrorLine(firstFailed ?? results.at(-1))
              : '',
        });
      }
    }
    for (const child of suite.suites ?? []) walk(child, suiteFile, path);
  };
  for (const suite of report?.suites ?? []) walk(suite, suite.file ?? '', []);

  const counts = { expected: 0, flaky: 0, unexpected: 0, skipped: 0, other: 0 };
  for (const item of items) {
    if (item.status in counts) counts[item.status] += 1;
    else counts.other += 1;
  }
  const total = items.length;
  const executed = total - counts.skipped;
  const flakyRate = executed > 0 ? (counts.flaky / executed) * 100 : 0;
  const retries = items.reduce((sum, item) => sum + item.retries, 0);

  const failureBySpec = new Map();
  for (const item of items) {
    if (item.status !== 'unexpected') continue;
    const key = item.file || '(unknown)';
    failureBySpec.set(key, (failureBySpec.get(key) ?? 0) + 1);
  }
  const failures = [...failureBySpec.entries()]
    .map(([file, count]) => ({ file, count }))
    .sort((a, b) => b.count - a.count || a.file.localeCompare(b.file));
  const flakyTests = items
    .filter((item) => item.status === 'flaky')
    .sort((a, b) => a.file.localeCompare(b.file) || a.title.localeCompare(b.title))
    .map(({ file, title, attempts, retries: retryCount, project, error }) => ({
      file,
      title,
      attempts,
      retries: retryCount,
      project,
      error,
    }));

  return {
    stats: report?.stats ?? null,
    totals: {
      total,
      executed,
      expected: counts.expected,
      flaky: counts.flaky,
      unexpected: counts.unexpected,
      skipped: counts.skipped,
      other: counts.other,
      flakyRate: Number(flakyRate.toFixed(2)),
      retries,
    },
    failures,
    flakyTests,
  };
}

const cell = (value) => String(value).replaceAll('|', '\\|').replace(/\s+/g, ' ');

/** 纯函数：渲染 Job Summary Markdown。scope 用于区分 smoke（CI）/ full（nightly）两份基线。 */
export function renderMarkdown(analysis, source, scope = '') {
  const t = analysis.totals;
  const suffix = scope ? ` · ${scope}` : '';
  const lines = [
    `## E2E 质量摘要（Playwright，ENG-04${suffix}）`,
    '',
    `数据来源：\`${source}\``,
    '',
    '| 指标 | 数值 |',
    '|---|---|',
    `| 用例总数 | ${t.total} |`,
    `| 执行（不含跳过） | ${t.executed} |`,
    `| 首次通过 | ${t.expected} |`,
    `| 重试后通过（flaky） | ${t.flaky}（${t.flakyRate}%） |`,
    `| 失败（unexpected） | ${t.unexpected} |`,
    `| 跳过 | ${t.skipped} |`,
    `| 额外重试次数 | ${t.retries} |`,
    '',
  ];
  if (analysis.failures.length === 0) {
    lines.push('### 失败 Top（按 spec）', '', '无失败用例。', '');
  } else {
    lines.push(
      '### 失败 Top（按 spec）',
      '',
      '| Spec | 失败数 |',
      '|---|---|',
      ...analysis.failures.slice(0, 10).map((row) => `| ${cell(row.file)} | ${row.count} |`),
      '',
    );
  }
  if (analysis.flakyTests.length === 0) {
    lines.push('### Flaky 用例（重试后通过）', '', '无重试后通过的用例。', '');
  } else {
    lines.push(
      '### Flaky 用例（重试后通过）',
      '',
      '| Spec | 用例 | 尝试次数 |',
      '|---|---|---|',
      ...analysis.flakyTests
        .slice(0, 20)
        .map((row) => `| ${cell(row.file)} | ${cell(row.title)} | ${row.attempts} |`),
      '',
    );
  }
  return `${lines.join('\n')}\n`;
}

function parseArgs(argv) {
  let reportArg;
  let jsonOutArg;
  let scopeArg;
  let noJson = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--no-json') noJson = true;
    else if (arg === '--json-out') jsonOutArg = argv[++i];
    else if (arg === '--scope') scopeArg = argv[++i];
    else if (!reportArg && !arg.startsWith('--')) reportArg = arg;
  }
  return { reportArg, jsonOutArg, scopeArg, noJson };
}

export function appendNote(summaryPath, note) {
  if (summaryPath) appendFileSync(summaryPath, `## E2E 质量摘要\n\n${note}\n`, 'utf8');
}

function main() {
  const { reportArg, jsonOutArg, scopeArg, noJson } = parseArgs(process.argv.slice(2));
  const reportPath = resolve(reportArg ?? DEFAULT_REPORT);
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  const scope = scopeArg ?? process.env.WBFM_E2E_SCOPE ?? '';

  if (!existsSync(reportPath)) {
    const message = `未找到 Playwright JSON 报告：${reportPath}（E2E 可能未运行到用例阶段）`;
    console.log(message);
    appendNote(summaryPath, message);
    return;
  }
  let report;
  try {
    report = JSON.parse(readFileSync(reportPath, 'utf8'));
  } catch (error) {
    const message = `无法解析 Playwright JSON 报告：${error.message}`;
    console.error(message);
    appendNote(summaryPath, message);
    return;
  }
  const analysis = analyzeResults(report);
  const markdown = renderMarkdown(analysis, reportPath, scope);
  if (summaryPath) {
    appendFileSync(summaryPath, markdown, 'utf8');
    console.log(
      `E2E 质量摘要已写入 Job Summary：flaky ${analysis.totals.flaky}/${analysis.totals.executed}` +
        `（${analysis.totals.flakyRate}%），失败 ${analysis.totals.unexpected}，重试 ${analysis.totals.retries} 次`,
    );
  } else {
    console.log(markdown);
  }
  if (!noJson) {
    const out = resolve(jsonOutArg ?? join(dirname(reportPath), 'e2e-quality.json'));
    writeFileSync(
      out,
      `${JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          source: reportPath,
          scope: scope || undefined,
          totals: analysis.totals,
          failuresBySpec: analysis.failures,
          flakyTests: analysis.flakyTests,
        },
        null,
        2,
      )}\n`,
      'utf8',
    );
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
