import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'verify-fast.mjs');

function git(dir, args) {
  return spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
}

function makeRepo(overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbfm-verify-fast-'));
  git(dir, ['init', '-q']);
  git(dir, ['config', 'user.email', 'test@example.com']);
  git(dir, ['config', 'user.name', 'test']);
  const files = {
    'package.json': JSON.stringify({ name: 'fixture', scripts: { 'test:scripts': 'node -e "process.exit(0)"' } }, null, 2),
    'docs/plan/x.md': '# 计划\n\n初始正文。\n',
    'packages/shared/package.json': JSON.stringify({ name: '@wbfm/shared', scripts: { typecheck: 'node -e "process.exit(0)"', test: 'node -e "process.exit(0)"' } }, null, 2),
    'packages/shared/src/a.ts': 'export const a = 1;\n',
    'foo/bar.bin': 'binary\n',
    'scripts/check-ascii-width.mjs': "import fs from 'node:fs';\nfs.writeFileSync('run-marker.txt', 'ran');\nprocess.exit(0);\n",
    ...overrides,
  };
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  }
  git(dir, ['add', '-A']);
  git(dir, ['-c', 'commit.gpgsign=false', 'commit', '-qm', 'init']);
  return dir;
}

function run(dir, ...args) {
  const result = spawnSync(process.execPath, [SCRIPT, '--root', dir, ...args], { encoding: 'utf8' });
  return { code: result.status, out: `${result.stdout}${result.stderr}`, stdout: result.stdout };
}

test('v7.18 无改动 → 无需验证 exit 0', () => {
  const dir = makeRepo();
  const result = run(dir, '--json');
  assert.equal(result.code, 0);
  const report = JSON.parse(result.stdout);
  assert.equal(report.ok, true);
  assert.deepEqual(report.changed, []);
});

test('v7.18 docs 改动映射文档门禁，未安装门禁标记 skipped，dry-run 不执行', () => {
  const dir = makeRepo();
  fs.appendFileSync(path.join(dir, 'docs/plan/x.md'), '\n改动。\n', 'utf8');
  const result = run(dir, '--dry-run', '--json');
  assert.equal(result.code, 0);
  const report = JSON.parse(result.stdout);
  assert.ok(report.changed.includes('docs/plan/x.md'));
  assert.ok(report.planned.some((step) => step.id === 'check:ascii'));
  assert.ok(report.skipped.some((step) => step.id === 'check:knowledge' && step.reason === 'gate_not_installed'));
  assert.ok(report.skipped.some((step) => step.id === 'check:agent-context' && step.reason === 'gate_not_installed'));
  assert.deepEqual(report.executed, []);
  assert.equal(fs.existsSync(path.join(dir, 'run-marker.txt')), false);
});

test('v7.18 packages/shared 改动映射到包 typecheck/test', () => {
  const dir = makeRepo();
  fs.appendFileSync(path.join(dir, 'packages/shared/src/a.ts'), 'export const b = 2;\n', 'utf8');
  const result = run(dir, '--dry-run', '--json');
  assert.equal(result.code, 0);
  const report = JSON.parse(result.stdout);
  assert.ok(report.planned.some((step) => step.id === 'package:@wbfm/shared:typecheck'));
  assert.ok(report.planned.some((step) => step.id === 'package:@wbfm/shared:test'));
});

test('v7.18 未知路径显式 UNMAPPED 且不静默通过', () => {
  const dir = makeRepo();
  fs.appendFileSync(path.join(dir, 'foo/bar.bin'), 'changed\n', 'utf8');
  const result = run(dir, '--dry-run', '--json');
  assert.notEqual(result.code, 0);
  const report = JSON.parse(result.stdout);
  assert.deepEqual(report.unmapped, ['foo/bar.bin']);
  assert.equal(report.ok, false);
});

test('v7.18 子命令失败透传退出码', () => {
  const dir = makeRepo({
    'scripts/check-ascii-width.mjs': 'process.exit(3);\n',
  });
  fs.appendFileSync(path.join(dir, 'docs/plan/x.md'), '\n改动。\n', 'utf8');
  const result = run(dir, '--json');
  assert.equal(result.code, 3);
  const report = JSON.parse(result.stdout);
  assert.equal(report.exitCode, 3);
  assert.equal(report.executed[0].status, 3);
});
