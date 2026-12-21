import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'repo-health-check.mjs');

function git(dir, args) {
  return spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
}

function basePolicy(overrides = {}) {
  return {
    schemaVersion: '1.0',
    updatedAt: '2026-12-22',
    tracked: { maxFiles: 50, maxBytes: 10000000, maxLargeFiles: 10, largeFileBytes: 1024, hardMaxFileBytes: 2048 },
    largeFileAllowlist: [],
    ignoreHygiene: ['.agent-collab/.env.collab'],
    localCache: { reclaimableAllowlist: ['.tmp/', '.tmp-*.log'], needsReview: ['NVIDIA Corporation/'] },
    neverReclaim: ['docs/'],
    ...overrides,
  };
}

function fixture({ policy = basePolicy(), files = {}, ignore = ['.agent-collab/', '.tmp/', '/.tmp-*'], forceAdd = [] } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbfm-repo-health-'));
  git(dir, ['init', '-q']);
  git(dir, ['config', 'user.email', 'test@example.com']);
  git(dir, ['config', 'user.name', 'test']);
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'scripts/.repo-health-policy.json'), `${JSON.stringify(policy, null, 2)}\n`, 'utf8');
  if (ignore.length) fs.writeFileSync(path.join(dir, '.gitignore'), `${ignore.join('\n')}\n`, 'utf8');
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  }
  git(dir, ['add', '-A']);
  for (const rel of forceAdd) git(dir, ['add', '-f', rel]);
  git(dir, ['-c', 'commit.gpgsign=false', 'commit', '-qm', 'init']);
  return dir;
}

function run(dir, ...args) {
  const result = spawnSync(process.execPath, [SCRIPT, ...args, '--root', dir], { encoding: 'utf8' });
  return { code: result.status, out: `${result.stdout}${result.stderr}`, stdout: result.stdout };
}

test('v7.17 干净夹具 check 通过', () => {
  const dir = fixture({ files: { 'docs/keep.md': '# 文档\n\n正文。\n' } });
  const result = run(dir, 'check', '--json');
  assert.equal(result.code, 0);
  const report = JSON.parse(result.stdout);
  assert.equal(report.ok, true);
  assert.ok(report.trackedFiles >= 2);
});

test('v7.17 tracked 文件数/字节超阈值失败', () => {
  const policy = basePolicy({ tracked: { maxFiles: 1, maxBytes: 10000000, maxLargeFiles: 10, largeFileBytes: 1024, hardMaxFileBytes: 2048 } });
  const dir = fixture({ policy, files: { 'docs/keep.md': '# 文档\n\n正文。\n' } });
  const result = run(dir, 'check', '--json');
  assert.notEqual(result.code, 0);
  assert.match(JSON.parse(result.stdout).failures.join('\n'), /tracked 文件数超阈值/);
});

test('v7.17 大文件报告与硬上限/白名单', () => {
  const passDir = fixture({ files: { 'assets/small.bin': 'a'.repeat(1500) } });
  assert.equal(run(passDir, 'check', '--json').code, 0);
  const failDir = fixture({ files: { 'assets/big.bin': 'a'.repeat(3000) } });
  const failed = run(failDir, 'check', '--json');
  assert.notEqual(failed.code, 0);
  assert.match(JSON.parse(failed.stdout).failures.join('\n'), /大文件超过硬上限/);
  const allowedDir = fixture({ policy: basePolicy({ largeFileAllowlist: ['assets/*.bin'] }), files: { 'assets/big.bin': 'a'.repeat(3000) } });
  assert.equal(run(allowedDir, 'check', '--json').code, 0);
});

test('v7.17 忽略卫生缺失失败', () => {
  const dir = fixture({ ignore: [], files: { '.agent-collab/.env.collab': 'KEY=placeholder\n' } });
  const result = run(dir, 'check', '--json');
  assert.notEqual(result.code, 0);
  assert.match(JSON.parse(result.stdout).failures.join('\n'), /忽略卫生缺失/);
});

test('v7.17 prune --dry-run 分类正确且零删除；无 --dry-run 拒绝', () => {
  const dir = fixture({
    files: {
      'docs/keep.md': '# 文档\n\n正文。\n',
      '.tmp/cache.bin': 'c'.repeat(200),
      '.tmp/tracked.txt': 't'.repeat(10),
      '.tmp-demo.log': 'l'.repeat(50),
      'NVIDIA Corporation/log.txt': 'n'.repeat(300),
    },
    forceAdd: ['.tmp/tracked.txt'],
  });
  const before = fs.readdirSync(dir).sort().join(',');
  const result = run(dir, 'prune', '--dry-run', '--json');
  assert.equal(result.code, 0);
  const report = JSON.parse(result.stdout);
  assert.equal(report.deleted, 0);
  assert.equal(report.files, 2);
  assert.equal(report.bytes, 250);
  assert.ok(report.skippedTracked.includes('.tmp/tracked.txt'));
  assert.ok(report.needsReview.some((row) => row.pattern === 'NVIDIA Corporation/'));
  assert.equal(fs.readdirSync(dir).sort().join(','), before);
  assert.ok(fs.existsSync(path.join(dir, '.tmp/cache.bin')));
  const refused = run(dir, 'prune');
  assert.notEqual(refused.code, 0);
  assert.ok(fs.existsSync(path.join(dir, '.tmp/cache.bin')));
});
