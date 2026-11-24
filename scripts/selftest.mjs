#!/usr/bin/env node
/**
 * 质量工程专项 F：`pnpm selftest` 最小版。
 *
 * 只跑定向 vitest（不构建、不打包），用真实文件库与真实沙箱验证跨层场景：
 * 补偿重启恢复、能力包验签、运行保留 dry-run、路径越界拒绝、回滚 dry-run，
 * 以及沙箱越界拒绝与降级。
 * 每个场景按 `[场景名]` 前缀汇总为 PASS/FAIL/SKIP，失败时给出定位提示。
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const REPORT_DIR = mkdtempSync(join(tmpdir(), 'wbfm-selftest-report-'));
const TARGETS = [
  {
    filter: '@wbfm/core',
    file: 'src/flow/reliability/__tests__/selftest-scenarios.test.ts',
  },
  {
    filter: '@wbfm/sandbox',
    file: 'src/__tests__/sandbox-selftest.test.ts',
  },
];

const HINTS = {
  补偿重启恢复: '检查 compensation-service 的 recover()/sweep() 与重放触发方式',
  能力包验签: '检查 capabilities/signature.ts 的 payload 与信任公钥匹配',
  '保留 dry-run': '检查 retention-service cleanup() 的 dryRun 分支与 finished_at 语义',
  路径越界拒绝: '检查 workspace/file-guard.ts 的根判定、系统目录与 realpath 规范化',
  '回滚 dry-run': '检查 rollback-service 的 dryRun、冲突检测与快照 blob 读取',
  沙箱越界拒绝: '检查 sandbox/acl.ts 授权根同步与 host-manager 直接 CreateProcess 的令牌',
  沙箱降级: '检查 sandbox/cli-runner.ts 的 decideSandboxPolicy 与降级审计',
};

function readAssertions(report) {
  try {
    const parsed = JSON.parse(readFileSync(report, 'utf8'));
    return (parsed.testResults ?? []).flatMap((file) => file.assertionResults ?? []);
  } catch {
    return [];
  }
}

let exitCode = 1;
try {
  const assertions = TARGETS.flatMap((target, index) => {
    const report = join(REPORT_DIR, `result-${index}.json`);
    const run = spawnSync(
      'pnpm',
      [
        '--filter',
        target.filter,
        'exec',
        'vitest',
        'run',
        target.file,
        '--reporter=json',
        `--outputFile=${report}`,
      ],
      { cwd: ROOT, stdio: ['ignore', 'inherit', 'inherit'], shell: process.platform === 'win32' },
    );
    if (run.status !== 0 && readAssertions(report).length === 0) {
      console.error(`自测失败：${target.filter} 定向测试无法运行，请直接运行：`);
      console.error(`  pnpm --filter ${target.filter} exec vitest run ${target.file}`);
    }
    return readAssertions(report);
  });

  const scenarios = assertions
    .map((item) => ({ ...item, name: item.title?.match(/^\[([^\]]+)\]/)?.[1] }))
    .filter((item) => item.name);

  if (scenarios.length === 0) {
    console.error('自测失败：无法解析 vitest 结果，请检查上面的报错输出。');
    process.exit(1);
  }

  console.log(`\n质量工程自测（${scenarios.length} 个核心场景）`);
  let passed = 0;
  let failed = 0;
  for (const item of scenarios) {
    const status = item.status === 'passed' ? 'PASS' : item.status === 'failed' ? 'FAIL' : 'SKIP';
    if (status === 'PASS') passed += 1;
    if (status === 'FAIL') failed += 1;
    const ms = Math.round(item.duration ?? 0);
    console.log(`  ${status}  [${item.name}] ${ms}ms`);
    if (status === 'FAIL') {
      const detail = (item.failureMessages ?? []).join('\n').split('\n').slice(0, 3).join('\n');
      if (detail) console.log(`        ${detail.replace(/\n/g, '\n        ')}`);
      const hint = HINTS[item.name];
      if (hint) console.log(`        定位提示：${hint}`);
    }
  }
  console.log(`\n结论：${passed}/${scenarios.length} 通过，${failed} 个失败`);

  exitCode = failed === 0 ? 0 : 1;
} finally {
  rmSync(REPORT_DIR, { recursive: true, force: true });
}

process.exit(exitCode);
