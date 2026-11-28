import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SELFTEST_TARGETS } from './registry.mjs';
import { runTarget } from './runner.mjs';
import { collectScenarios, printReport, writeJsonReport } from './report.mjs';

function parseArgs(argv) {
  const args = { list: false, filter: '', json: '' };
  for (const arg of argv) {
    if (arg === '--list') args.list = true;
    else if (arg.startsWith('--filter=')) args.filter = arg.slice('--filter='.length).trim();
    else if (arg.startsWith('--json=')) args.json = arg.slice('--json='.length).trim();
  }
  return args;
}

function filterTargets(filter) {
  if (!filter) return SELFTEST_TARGETS;
  const needle = filter.toLowerCase();
  return SELFTEST_TARGETS.filter((target) =>
    [target.id, target.domain, target.file, target.filter].some((value) =>
      String(value).toLowerCase().includes(needle),
    ),
  );
}

function listTargets(targets) {
  console.log(`自测目标（${targets.length}）`);
  for (const target of targets) {
    console.log(`- ${target.id} [${target.domain}] since ${target.since}  ${target.filter} ${target.file}`);
    const names = Object.keys(target.hints ?? {});
    if (names.length > 0) console.log(`  场景：${names.join('、')}`);
  }
}

export async function runCli(argv) {
  const args = parseArgs(argv);
  const targets = filterTargets(args.filter);
  if (targets.length === 0) {
    console.error(`没有匹配的自测目标：${args.filter}`);
    return 1;
  }
  if (args.list) {
    listTargets(targets);
    return 0;
  }

  const reportDir = mkdtempSync(join(tmpdir(), 'wbfm-selftest-report-'));
  try {
    const results = targets.map((target, index) => runTarget(target, reportDir, index));
    const scenarios = collectScenarios(results);
    if (scenarios.length === 0) {
      console.error('自测失败：无法解析 vitest 结果，请检查上面的报错输出。');
      return 1;
    }
    const summary = printReport(scenarios, targets.length);
    if (args.json) {
      writeJsonReport(args.json, {
        generatedAt: new Date().toISOString(),
        targets: results.map(({ target, status }) => ({
          id: target.id,
          domain: target.domain,
          since: target.since,
          filter: target.filter,
          file: target.file,
          status: status === 0 ? 'passed' : 'failed',
        })),
        scenarios: scenarios.map(({ failureMessages, hint, ...rest }) => ({
          ...rest,
          failedReasons: failureMessages,
        })),
        summary,
      });
      console.log(`JSON 报告：${args.json}`);
    }
    return summary.failed === 0 ? 0 : 1;
  } finally {
    rmSync(reportDir, { recursive: true, force: true });
  }
}
