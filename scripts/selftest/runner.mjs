import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

export function readAssertions(report) {
  try {
    const parsed = JSON.parse(readFileSync(report, 'utf8'));
    return (parsed.testResults ?? []).flatMap((file) => file.assertionResults ?? []);
  } catch {
    return [];
  }
}

/** 跑一个注册目标；返回断言与退出状态，不抛错 */
export function runTarget(target, reportDir, index) {
  const report = join(reportDir, `result-${index}.json`);
  const run = spawnSync(
    'pnpm',
    ['--filter', target.filter, 'exec', 'vitest', 'run', target.file, '--reporter=json', `--outputFile=${report}`],
    { cwd: ROOT, stdio: ['ignore', 'inherit', 'inherit'], shell: process.platform === 'win32' },
  );
  const assertions = readAssertions(report);
  if (run.status !== 0 && assertions.length === 0) {
    console.error(`自测失败：${target.id} 定向测试无法运行，请直接运行：`);
    console.error(`  pnpm --filter ${target.filter} exec vitest run ${target.file}`);
  }
  return { target, assertions, status: run.status };
}
