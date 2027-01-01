#!/usr/bin/env node
/**
 * v7.70 ENG-04 收尾：E2E flaky 趋势入库（只读、非阻断）。
 *
 * 输入：本次运行产出的 `apps/web/test-results/e2e-quality.json`，以及最近 N 次
 * nightly `web-e2e-nightly` 的 artifact（通过 `gh run download` 读取历史 `e2e-quality.json`）。
 * 输出：Markdown 趋势表（写入 Job Summary）：每次运行的总数/执行/预期/flaky/失败/跳过/重试与
 * flaky 率，以及 N 次汇总结论（稳定 / 有 flaky / 存在失败）；`--json-out` 可写机器可读历史。
 *
 * 用法：
 *   node scripts/e2e/flaky-trend.mjs [--current <e2e-quality.json>] [--runs 5]
 *     [--repo owner/repo] [--workflow nightly.yml] [--json-out <file>] [--no-gh]
 * 任何历史 artifact 读取失败都不阻断（打印说明并只用已有报告）；脚本恒 exit 0。
 */
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DEFAULT_CURRENT = join(ROOT, 'apps', 'web', 'test-results', 'e2e-quality.json');
const ARTIFACT_NAME = 'web-e2e-nightly';

/** 归一化一份 e2e-quality.json（本脚本只关心趋势列） */
export function normalizeQuality(raw, meta = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const totals = raw.totals && typeof raw.totals === 'object' ? raw.totals : {};
  const num = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);
  const generatedAt =
    typeof raw.generatedAt === 'string' ? raw.generatedAt : meta.createdAt ?? null;
  return {
    generatedAt,
    createdAt: meta.createdAt ?? null,
    runId: meta.runId ?? null,
    headSha: meta.headSha ?? null,
    scope: typeof raw.scope === 'string' ? raw.scope : '',
    total: num(totals.total),
    executed: num(totals.executed),
    expected: num(totals.expected),
    flaky: num(totals.flaky),
    unexpected: num(totals.unexpected),
    skipped: num(totals.skipped),
    retries: num(totals.retries),
    flakyRate: Number(num(totals.flakyRate).toFixed(2)),
  };
}

export function loadQualityFile(filePath) {
  if (!filePath || !existsSync(filePath)) return null;
  try {
    return normalizeQuality(JSON.parse(readFileSync(filePath, 'utf8')));
  } catch {
    return null;
  }
}

/** 在 artifact 解压目录中查找 e2e-quality.json（通常位于 test-results/ 下） */
export function findQualityFiles(dir, depth = 0) {
  if (!dir || !existsSync(dir) || depth > 6) return [];
  const found = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    let stat;
    try {
      stat = statSync(full);
    } catch {
      continue;
    }
    if (stat.isDirectory()) found.push(...findQualityFiles(full, depth + 1));
    else if (name === 'e2e-quality.json') found.push(full);
  }
  return found;
}

const cell = (value) => String(value).replaceAll('|', '\\|').replace(/\s+/g, ' ');
const fmtTime = (value) => (value ? String(value).replace('T', ' ').replace(/\.\d+Z$/, 'Z') : '—');

/** 汇总 N 次运行并给出趋势结论 */
export function summarizeTrend(entries) {
  const list = Array.isArray(entries) ? entries : [];
  const sum = (key) => list.reduce((acc, item) => acc + (Number(item[key]) || 0), 0);
  const flaky = sum('flaky');
  const unexpected = sum('unexpected');
  const retries = sum('retries');
  const executed = sum('executed');
  const averageFlakyRate = list.length
    ? Number((list.reduce((acc, item) => acc + (Number(item.flakyRate) || 0), 0) / list.length).toFixed(2))
    : 0;
  const status =
    list.length === 0
      ? 'empty'
      : unexpected > 0
        ? 'unexpected'
        : flaky > 0 || retries > 0
          ? 'flaky'
          : 'stable';
  return {
    runs: list.length,
    total: sum('total'),
    executed,
    expected: sum('expected'),
    flaky,
    unexpected,
    skipped: sum('skipped'),
    retries,
    averageFlakyRate,
    status,
  };
}

export function renderTrendMarkdown(entries, options = {}) {
  const list = [...(Array.isArray(entries) ? entries : [])].sort((a, b) => {
    const ta = a.generatedAt ?? a.createdAt ?? '';
    const tb = b.generatedAt ?? b.createdAt ?? '';
    return tb.localeCompare(ta);
  });
  const summary = summarizeTrend(list);
  const lines = ['### E2E flaky 趋势（ENG-04，nightly 全量）', ''];
  if (options.note) lines.push(`> ${options.note}`, '');
  if (list.length === 0) {
    lines.push('暂无可用报告（当前运行未产出 e2e-quality.json，或历史 artifact 不可用）。');
    return lines.join('\n');
  }
  lines.push(
    '| 生成时间（UTC） | 运行 | 范围 | 总数 | 执行 | 预期 | Flaky | 失败 | 跳过 | 重试 | Flaky 率 |',
    '|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|',
  );
  for (const item of list) {
    const run = item.runId ? `#${item.runId}` : '本次';
    const sha = item.headSha ? ` ${String(item.headSha).slice(0, 7)}` : '';
    lines.push(
      `| ${fmtTime(item.generatedAt ?? item.createdAt)} | ${run}${sha} | ${cell(item.scope || '—')} | ` +
        `${item.total} | ${item.executed} | ${item.expected} | ${item.flaky} | ${item.unexpected} | ` +
        `${item.skipped} | ${item.retries} | ${item.flakyRate}% |`,
    );
  }
  lines.push('');
  const conclusion =
    summary.status === 'unexpected'
      ? `存在失败（unexpected ${summary.unexpected}）`
      : summary.status === 'flaky'
        ? `有 flaky/重试（flaky ${summary.flaky}，重试 ${summary.retries}）`
        : '稳定（0 flaky / 0 失败 / 0 重试）';
  lines.push(
    `**最近 ${summary.runs} 次汇总**：执行 ${summary.executed} 例，flaky ${summary.flaky}，失败 ${summary.unexpected}，` +
      `额外重试 ${summary.retries}，flaky 率均值 ${summary.averageFlakyRate}% → ${conclusion}。`,
  );
  lines.push(
    '',
    '> 只读趋势：当前运行取自本地 `e2e-quality.json`，历史取自 nightly `web-e2e-nightly` artifact（最近 N 次）；读取失败不阻断。',
  );
  return lines.join('\n');
}

function gh(args) {
  return spawnSync('gh', args, { encoding: 'utf8' });
}

/** 通过 gh CLI 拉取最近 N 次 nightly 的 e2e-quality.json（失败逐项跳过，返回 entries + 说明） */
export function fetchArtifactHistory({ repo, workflow, runs }) {
  if (!repo) return { entries: [], note: '未提供 --repo / GITHUB_REPOSITORY，跳过历史 artifact 拉取' };
  const listed = gh([
    'run',
    'list',
    '-R',
    repo,
    '-w',
    workflow,
    '-L',
    String(runs),
    '--json',
    'databaseId,createdAt,headSha,status,conclusion',
  ]);
  if (listed.status !== 0) {
    return {
      entries: [],
      note: `gh run list 失败，跳过历史趋势：${(listed.stderr || listed.stdout || '').trim().slice(0, 160)}`,
    };
  }
  let list = [];
  try {
    list = JSON.parse(listed.stdout || '[]');
  } catch {
    return { entries: [], note: 'gh run list 输出无法解析为 JSON，跳过历史趋势' };
  }
  const entries = [];
  let failed = 0;
  for (const run of list) {
    if (run.status !== 'completed') continue;
    const temp = mkdtempSync(join(tmpdir(), 'wbfm-flaky-trend-'));
    try {
      const downloaded = gh([
        'run',
        'download',
        String(run.databaseId),
        '-R',
        repo,
        '-n',
        ARTIFACT_NAME,
        '-D',
        temp,
      ]);
      if (downloaded.status !== 0) {
        failed += 1;
        continue;
      }
      const qualityFile = findQualityFiles(temp)[0];
      if (!qualityFile) {
        failed += 1;
        continue;
      }
      const raw = JSON.parse(readFileSync(qualityFile, 'utf8'));
      const entry = normalizeQuality(raw, {
        runId: run.databaseId,
        createdAt: run.createdAt,
        headSha: run.headSha,
      });
      if (entry) entries.push(entry);
    } catch {
      failed += 1;
    } finally {
      try {
        rmSync(temp, { recursive: true, force: true });
      } catch {
        // 临时目录清理失败不影响趋势输出
      }
    }
  }
  return {
    entries,
    note: `历史 artifact：已读取 ${entries.length} 次 nightly${failed > 0 ? `（${failed} 次无 ${ARTIFACT_NAME} artifact 或读取失败）` : ''}`,
  };
}

function argValue(args, name, fallback) {
  const idx = args.indexOf(name);
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
}

function main() {
  const args = process.argv.slice(2);
  const currentPath = resolve(argValue(args, '--current', DEFAULT_CURRENT));
  const runs = Number(argValue(args, '--runs', '5')) || 0;
  const repo = argValue(args, '--repo', process.env.GITHUB_REPOSITORY ?? '');
  const workflow = argValue(args, '--workflow', 'nightly.yml');
  const jsonOut = argValue(args, '--json-out', '');
  const noGh = args.includes('--no-gh');

  const current = loadQualityFile(currentPath);
  const entries = [];
  const notes = [];
  if (current) {
    entries.push(current);
    notes.push(`本次报告：\`${currentPath.replaceAll('\\', '/')}\``);
  } else {
    notes.push(`未找到本次 e2e-quality.json（${currentPath.replaceAll('\\', '/')}）`);
  }
  if (!noGh && runs > 0) {
    const history = fetchArtifactHistory({ repo, workflow, runs });
    if (history.note) notes.push(history.note);
    for (const item of history.entries) {
      if (current && item.generatedAt && item.generatedAt === current.generatedAt) continue;
      entries.push(item);
    }
  }
  console.log(renderTrendMarkdown(entries, { note: notes.join('；') }));
  if (jsonOut) {
    writeFileSync(
      resolve(jsonOut),
      `${JSON.stringify({ generatedAt: new Date().toISOString(), entries }, null, 2)}\n`,
      'utf8',
    );
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
