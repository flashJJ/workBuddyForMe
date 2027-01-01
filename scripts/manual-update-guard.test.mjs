import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decideUpdateGuard } from './manual-update-guard.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));

test('decideUpdateGuard：非交互缺少 --confirm 拒绝；显式 --confirm 放行；交互终端走确认提示', () => {
  assert.equal(decideUpdateGuard(['--update'], false), 'refuse');
  assert.equal(decideUpdateGuard(['--update', '--confirm'], false), 'confirmed');
  assert.equal(decideUpdateGuard(['--confirm', '--update'], false), 'confirmed');
  assert.equal(decideUpdateGuard(['--update'], true), 'prompt');
  assert.equal(decideUpdateGuard(['--update', '--confirm'], true), 'confirmed');
  assert.equal(decideUpdateGuard([], false), 'refuse');
});

test('所有可改写基线的 --update 脚本都接入人工确认守卫', () => {
  const updateScripts = fs
    .readdirSync(DIR)
    .filter((file) => file.endsWith('.mjs') && !file.endsWith('.test.mjs'))
    .filter((file) => {
      const text = fs.readFileSync(path.join(DIR, file), 'utf8');
      return text.includes("process.argv.includes('--update')") || /args\.update\b/.test(text);
    })
    .sort();
  assert.ok(updateScripts.length >= 6, `应识别至少 6 个 --update 脚本，实际：${updateScripts.join(',')}`);
  for (const file of updateScripts) {
    const text = fs.readFileSync(path.join(DIR, file), 'utf8');
    assert.match(text, /manual-update-guard\.mjs/, `${file} 未引入人工确认守卫`);
    assert.match(text, /confirmManualUpdate\s*\(/, `${file} 未在 --update 分支调用 confirmManualUpdate`);
  }
});

test('check-doc-links 实测：非交互 --update 被拒绝且基线保持不变；--confirm 才允许下调', async () => {
  const { spawnSync } = await import('node:child_process');
  const os = await import('node:os');
  const script = path.join(DIR, 'check-doc-links.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbfm-update-guard-'));
  const git = (args) => spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
  git(['init', '-q']);
  git(['config', 'user.email', 'test@example.com']);
  git(['config', 'user.name', 'test']);
  fs.mkdirSync(path.join(dir, 'docs'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'docs/a.md'), '# A\n\n[有效](./b.md)\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'docs/b.md'), '# B\n', 'utf8');
  const baselinePath = path.join(dir, 'scripts/.doc-links-baseline.json');
  fs.writeFileSync(baselinePath, `${JSON.stringify({ 'docs/a.md': ['./old-missing.md'] }, null, 2)}\n`, 'utf8');
  git(['add', '-A']);
  git(['-c', 'commit.gpgsign=false', 'commit', '-qm', 'init']);
  const before = fs.readFileSync(baselinePath, 'utf8');

  const refused = spawnSync(process.execPath, [script, '--root', dir, '--update'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  assert.notEqual(refused.status, 0, '非交互 --update 应被拒绝');
  assert.match(`${refused.stdout}${refused.stderr}`, /manual-update-guard|拒绝在非交互环境/);
  assert.equal(fs.readFileSync(baselinePath, 'utf8'), before, '被拒绝时不得改写基线');

  const allowed = spawnSync(process.execPath, [script, '--root', dir, '--update', '--confirm'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  assert.equal(allowed.status, 0, `${allowed.stdout}${allowed.stderr}`);
  assert.deepEqual(JSON.parse(fs.readFileSync(baselinePath, 'utf8')), {});
});
