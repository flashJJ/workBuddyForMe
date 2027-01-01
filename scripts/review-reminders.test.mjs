import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SOON_MINORS,
  classifyReviewItems,
  collectReviewItems,
  parseReviewVersion,
  renderReviewReminders,
  scanReviewItems,
} from './review-reminders.mjs';

test('parseReviewVersion：接受 7.73 / v7.80 / 7.70.3，拒绝非法值', () => {
  assert.deepEqual(parseReviewVersion('7.73'), { major: 7, minor: 73, patch: 0 });
  assert.deepEqual(parseReviewVersion('v7.80'), { major: 7, minor: 80, patch: 0 });
  assert.deepEqual(parseReviewVersion('7.70.3'), { major: 7, minor: 70, patch: 3 });
  assert.equal(parseReviewVersion('soon'), null);
  assert.equal(parseReviewVersion(''), null);
  assert.equal(parseReviewVersion(null), null);
});

test('collectReviewItems：数组/嵌套对象/根级 reviewBy 均收集，跳过 reviewBy 键自身递归', () => {
  const sample = {
    entries: [{ path: 'a.ts', maxLines: 400, reason: 'legacy', reviewBy: 'v7.73' }],
    nested: { deeper: { edge: 'a -> b', reason: 'soon', reviewBy: '7.72' } },
    old: { reviewBy: '7.69', reason: 'old' },
    far: { reviewBy: '7.80', reason: 'far' },
  };
  const items = collectReviewItems(sample, 'sample.json');
  assert.equal(items.length, 4);
  assert.deepEqual(
    items.map((item) => item.path).sort(),
    ['entries[0]', 'far', 'nested.deeper', 'old'].sort(),
  );
  const rootItem = collectReviewItems({ reviewBy: '7.73', note: 'root note' }, 'root.json');
  assert.equal(rootItem[0].path, '(root)');
  assert.equal(rootItem[0].hint, 'root note');
});

test('classifyReviewItems / renderReviewReminders：过期、临近、排期、非法格式与 Markdown 汇总', () => {
  const items = collectReviewItems(
    {
      entries: [
        { path: 'a.ts', reason: 'legacy', reviewBy: 'v7.73' },
        { path: 'b.ts', reason: 'legacy', reviewBy: 'v7.73' },
      ],
      soon: { reviewBy: '7.72', reason: 'soon' },
      old: { reviewBy: '7.69', reason: 'old' },
      far: { reviewBy: '7.80', reason: 'far' },
      bad: { reviewBy: 'later', reason: 'bad' },
    },
    'sample.json',
  );
  const rows = classifyReviewItems(items, '7.70.3', SOON_MINORS);
  assert.equal(rows.expired.length, 1);
  assert.equal(rows.expired[0].path, 'old');
  assert.equal(rows.dueSoon.length, 3);
  assert.equal(rows.scheduled.length, 1);
  assert.equal(rows.unknown.length, 1);
  const { markdown } = renderReviewReminders({ currentVersion: '7.70.3', items, soonMinors: 3 });
  assert.match(markdown, /当前版本 v7\.70\.3；扫描 1 个来源 \/ 6 条 reviewBy/);
  assert.match(markdown, /已到期 \*\*1\*\*、临近到期（≤3 个 minor）\*\*3\*\*、排期 \*\*1\*\*、无法解析 \*\*1\*\*/);
  assert.match(markdown, /#### 已到期/);
  assert.match(markdown, /\| v7\.73 \| sample\.json \| 2 \|/);
  assert.match(markdown, /#### 排期中/);
  assert.match(markdown, /#### 无法解析 reviewBy/);
});

test('仓库基线扫描：reviewBy 均可解析且含结构/行数/核心域等来源', () => {
  const items = scanReviewItems();
  assert.ok(items.length >= 50, `reviewBy 条目应 >= 50，实际 ${items.length}`);
  const sources = new Set(items.map((item) => item.source));
  for (const expected of [
    '.structure-baseline.json',
    '.lines-whitelist.json',
    '.core-domain-deps-baseline.json',
    '.route-db-baseline.json',
    '.env-contract.json',
  ]) {
    assert.ok(sources.has(expected), `应扫描到 ${expected}`);
  }
  const rows = classifyReviewItems(items, '7.70.3', SOON_MINORS);
  assert.equal(rows.unknown.length, 0, '仓库内 reviewBy 应全部可解析');
  const { markdown } = renderReviewReminders({ currentVersion: '7.70.3', items });
  assert.match(markdown, /### 基线 reviewBy 续期提醒（ENG-05）/);
  assert.match(markdown, /只读提醒：不修改基线、不阻断/);
});
