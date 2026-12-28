import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyFile, parseGitLog, renderReport, summarize } from './inventory.mjs';

test('parseGitLog 解析提交、日期与变更文件', () => {
  const commits = parseGitLog([
    '__COMMIT__abc1234|2026-12-28|fix(obs): 修复迟到结果',
    'apps/web/src/lib/server/observation/scene-store.ts',
    'apps/desktop/src/main/observation/runtime.ts',
    '',
    '__COMMIT__def5678|2026-12-27|docs: 更新 runbook',
    'docs/runbooks/bug-hunt.md',
  ].join('\n'));
  assert.equal(commits.length, 2);
  assert.equal(commits[0].hash, 'abc1234');
  assert.deepEqual(commits[0].files, [
    'apps/web/src/lib/server/observation/scene-store.ts',
    'apps/desktop/src/main/observation/runtime.ts',
  ]);
  assert.equal(commits[1].subject, 'docs: 更新 runbook');
});

test('classifyFile 映射固定视角并兜底 general', () => {
  assert.ok(classifyFile('apps/desktop/src/preload/index.ts').includes('contract'));
  assert.ok(classifyFile('apps/desktop/src/main/pet/overlay/target-highlight.ts').includes('privacy'));
  assert.ok(classifyFile('packages/sandbox/src/host/host-manager.ts').includes('concurrency'));
  assert.deepEqual(classifyFile('README.md'), ['general']);
});

test('summarize 统计文件变更次数并按命中排序视角', () => {
  const commits = parseGitLog([
    '__COMMIT__a|2026-12-28|one',
    'apps/desktop/src/main/observation/runtime.ts',
    'apps/web/src/features/pet/pet-stage.tsx',
    '__COMMIT__b|2026-12-28|two',
    'apps/desktop/src/main/observation/runtime.ts',
  ].join('\n'));
  const { files, angles } = summarize(commits);
  assert.equal(files[0].file, 'apps/desktop/src/main/observation/runtime.ts');
  assert.equal(files[0].changes, 2);
  assert.equal(angles[0].hits >= 2, true);
});

test('renderReport 包含范围、提交、文件、视角与收尾检查', () => {
  const report = renderReport({
    since: 'v7.67',
    commits: [{ hash: 'abc1234', date: '2026-12-28', subject: 'fix|test', files: [] }],
    files: [{ file: 'a.ts', changes: 2, angles: ['privacy'] }],
    angles: [{ id: 'privacy', label: '隐私与安全边界', hits: 2 }],
    registry: { total: 230, latest: 'B-230' },
  });
  assert.match(report, /since v7\.67/);
  assert.match(report, /fix\/test/);
  assert.match(report, /隐私与安全边界/);
  assert.match(report, /B-230/);
  assert.match(report, /bug-registry/);
});
