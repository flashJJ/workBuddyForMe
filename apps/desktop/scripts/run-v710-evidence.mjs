// v7.10 Task 7（P2-6）：打包真机 E2E 原始报告归档脚本。
// 运行前先构建打包目录（pnpm --filter @wbfm/desktop pack:dir）；本脚本把 Playwright JSON 报告与可读日志
// 写入 docs/plan/v7.10/evidence/，供发布审计核对每一轮结果。
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(here, '..');
const repoRoot = path.resolve(desktopDir, '..', '..');
const tag = (process.argv[2] ?? new Date().toISOString().slice(0, 10)).replace(/[^0-9A-Za-z_-]/g, '-');
const evidenceDir = path.join(repoRoot, 'docs', 'plan', 'v7.10', 'evidence');
mkdirSync(evidenceDir, { recursive: true });
const jsonRel = path.join('docs', 'plan', 'v7.10', 'evidence', `v710-packaged-e2e-${tag}.json`);
const jsonAbs = path.join(evidenceDir, `v710-packaged-e2e-${tag}.json`);
const logAbs = path.join(evidenceDir, `v710-packaged-e2e-${tag}.log`);
const specs = [
  'e2e/v710-desktop-write.spec.ts',
  'e2e/v710-desktop-negative-stop.spec.ts',
  'e2e/v710-desktop-target-recheck.spec.ts',
  'e2e/computer-input.spec.ts',
];

const result = spawnSync(
  'pnpm',
  ['exec', 'playwright', 'test', ...specs, '--reporter=list'],
  {
    cwd: desktopDir,
    shell: process.platform === 'win32',
    env: { ...process.env, WBFM_PLAYWRIGHT_JSON_REPORT: jsonRel },
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  },
);
const stripAnsi = (text) => String(text ?? '').replace(/\x1b\[[0-9;]*m/g, '');
const log = `${stripAnsi(result.stdout)}${stripAnsi(result.stderr)}`;
writeFileSync(logAbs, log, 'utf8');
process.stdout.write(log);
console.log(`\n[v710-evidence] JSON: ${jsonAbs}`);
console.log(`[v710-evidence] LOG:  ${logAbs}`);
if (result.status !== 0) process.exit(result.status ?? 1);
