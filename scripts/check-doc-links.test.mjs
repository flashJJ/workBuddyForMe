import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'check-doc-links.mjs');

function git(dir, args) {
  return spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
}

function fixture({ files = {}, baseline = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbfm-doc-links-'));
  git(dir, ['init', '-q']);
  git(dir, ['config', 'user.email', 'test@example.com']);
  git(dir, ['config', 'user.name', 'test']);
  const all = {
    'docs/guide/b.md': '# B\n\n正文。\n',
    'docs/a.md': '# A\n\n见 [B](./guide/b.md)。\n',
    ...files,
  };
  for (const [rel, content] of Object.entries(all)) {
    if (content === null) continue;
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  }
  if (baseline !== null) {
    fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'scripts/.doc-links-baseline.json'), `${JSON.stringify(baseline, null, 2)}\n`, 'utf8');
  }
  git(dir, ['add', '-A']);
  git(dir, ['-c', 'commit.gpgsign=false', 'commit', '-qm', 'init']);
  return dir;
}

function run(dir, ...args) {
  const result = spawnSync(process.execPath, [SCRIPT, '--root', dir, ...args], { encoding: 'utf8' });
  return { code: result.status, out: `${result.stdout}${result.stderr}`, stdout: result.stdout };
}

function readBaseline(dir) {
  return JSON.parse(fs.readFileSync(path.join(dir, 'scripts/.doc-links-baseline.json'), 'utf8'));
}

test('公开副本仅保留 docs/roadmap 时跳过内部链接检查', () => {
  const dir = fixture({
    files: {
      'docs/roadmap/README.md': '# 路线图\n\n[方案](../plan/v7.34/README.md) [博客](../../blog/v7.34/)\n',
    },
  });
  const result = run(dir, '--json');
  assert.equal(result.code, 0);
  const report = JSON.parse(result.stdout);
  assert.equal(report.ok, true);
  assert.equal(report.skipped, true);
});

test('v7.20 有效相对链接、外链/file/锚点与代码块忽略均通过', () => {
  const dir = fixture({
    files: {
      'README.md': [
        '# 根',
        '',
        '[指南](./docs/a.md) [外链](https://example.com/x) [邮件](mailto:a@b.com) [锚点](#top)',
        '[文件](file:///E:/tmp/x.md)',
        '```md',
        '[代码块忽略](./not-exist.md)',
        '```',
        '',
      ].join('\n'),
    },
  });
  const result = run(dir);
  assert.equal(result.code, 0);
  assert.match(result.out, /文档链接检查通过/);
});

test('v7.20 基线外新增坏链失败并列出', () => {
  const dir = fixture({ files: { 'docs/a.md': '# A\n\n[坏链](./missing.md)\n' } });
  const result = run(dir, '--json');
  assert.equal(result.code, 1);
  const report = JSON.parse(result.stdout);
  assert.equal(report.ok, false);
  assert.deepEqual(report.added, ['docs/a.md -> ./missing.md']);
});

test('v7.20 基线内坏链通过，--report 列出全部', () => {
  const dir = fixture({
    files: { 'docs/a.md': '# A\n\n[坏链](./missing.md)\n' },
    baseline: { 'docs/a.md': ['./missing.md'] },
  });
  const check = run(dir);
  assert.equal(check.code, 0);
  const report = run(dir, '--report');
  assert.equal(report.code, 0);
  assert.match(report.out, /docs\/a\.md:3 -> \.\/missing\.md/);
});

test('v7.20 --update 拒绝基线外新增坏链', () => {
  const dir = fixture({
    files: { 'docs/a.md': '# A\n\n[旧坏链](./missing.md) [新坏链](./missing2.md)\n' },
    baseline: { 'docs/a.md': ['./missing.md'] },
  });
  const before = fs.readFileSync(path.join(dir, 'scripts/.doc-links-baseline.json'), 'utf8');
  const result = run(dir, '--update', '--confirm');
  assert.notEqual(result.code, 0);
  assert.match(result.out, /拒绝更新基线/);
  assert.equal(fs.readFileSync(path.join(dir, 'scripts/.doc-links-baseline.json'), 'utf8'), before);
});

test('v7.20 --update 可下调已修复基线，缺失基线可初始化', () => {
  const dir = fixture({
    files: { 'docs/a.md': '# A\n\n[有效](./guide/b.md)\n' },
    baseline: { 'docs/a.md': ['./old-missing.md'] },
  });
  const updated = run(dir, '--update', '--confirm');
  assert.equal(updated.code, 0);
  assert.deepEqual(readBaseline(dir), {});
  const initDir = fixture({ files: { 'docs/a.md': '# A\n\n[坏链](./missing.md)\n' }, baseline: null });
  assert.equal(run(initDir, '--update', '--confirm').code, 0);
  assert.deepEqual(readBaseline(initDir), { 'docs/a.md': ['./missing.md'] });
});
