import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  LedgerInputError,
  analyzeLedger,
  extractEntries,
  parseCliArgs,
  summarize,
} from './vrma-ledger.mjs';

const sha = (label) => createHash('sha256').update(`vrma-ledger-test:${label}`).digest('hex');

function fixture(overrides = {}) {
  return {
    id: 'clip-a',
    source: 'Booth',
    sourceUrl: 'https://example.test/booth/clip-a',
    sha256: sha('a'),
    downloadStatus: 'cached',
    reviewStatus: 'approved',
    redistribution: 'yes',
    ...overrides,
  };
}

function codes(report) {
  return report.unlockConditions.map((item) => item.code);
}

test('改名复制与同 hash 跨来源只计一次，并合并来源证据', () => {
  const hash = sha('same');
  const report = analyzeLedger({
    assets: [
      fixture({ id: 'original', sha256: hash, source: 'Booth' }),
      fixture({
        id: 'renamed-copy',
        sha256: hash.toUpperCase(),
        source: 'Booth',
        reviewStatus: undefined,
        redistribution: undefined,
      }),
      fixture({
        id: 'clip-a',
        sha256: hash,
        source: 'Mirror',
        sourceUrl: 'https://example.test/mirror/clip-a',
        reviewStatus: undefined,
        redistribution: 'unknown',
      }),
    ],
  });

  assert.equal(report.candidates, 3);
  assert.equal(report.validHashEntries, 3);
  assert.equal(report.invalid, 0);
  assert.equal(report.duplicates, 2);
  assert.equal(report.uniqueCandidates, 1);
  assert.equal(report.acquired, 1);
  assert.equal(report.uniqueVrma, 1);
  assert.equal(report.approved, 1);
  assert.equal(report.redistributionYes, 1);
  assert.equal(report.bundleReady, 1);
  assert.deepEqual(report.assets[0].sources.sort(), ['Booth', 'Mirror']);
  assert.equal(report.assets[0].sourceUrls.length, 2);
});

test('缺失、非法和冲突 SHA 进入 invalid，且不冒充已取得 VRMA', () => {
  const report = analyzeLedger({
    items: [
      fixture({ id: 'missing', sha256: undefined }),
      fixture({ id: 'short', sha256: 'abcd' }),
      fixture({ id: 'conflict', sha256: sha('one'), checksum: sha('two') }),
      fixture({ id: 'candidate-only', downloadStatus: 'candidate' }),
      fixture({ id: 'valid', sha256: sha('valid') }),
    ],
  });

  assert.equal(report.candidates, 5);
  assert.equal(report.invalid, 3);
  assert.equal(report.invalidReasons.missing, 1);
  assert.equal(report.invalidReasons.malformed, 1);
  assert.equal(report.invalidReasons.conflicting, 1);
  assert.equal(report.acquired, 1);
  assert.equal(report.uniqueVrma, 1);
  assert.equal(report.remainingToTarget, 99);
  assert.ok(codes(report).includes('fix-invalid-hashes'));
  assert.deepEqual(report.invalidEntries.map((item) => item.sourceId), ['missing', 'short', 'conflict']);
});

test('缺许可、unknown、no 均不可计入 redistributionYes 或 bundleReady', () => {
  const report = summarize([
    fixture({ id: 'missing-license', sha256: sha('missing-license'), redistribution: undefined }),
    fixture({ id: 'unknown-license', sha256: sha('unknown-license'), redistribution: 'unknown' }),
    fixture({ id: 'no-license', sha256: sha('no-license'), redistribution: undefined, license: { redistribution: 'no' } }),
  ]);

  assert.equal(report.uniqueVrma, 3);
  assert.equal(report.approved, 3);
  assert.equal(report.missingLicense, 1);
  assert.equal(report.redistributionYes, 0);
  assert.equal(report.redistributionNo, 1);
  assert.equal(report.redistributionUnknown, 2);
  assert.equal(report.bundleReady, 0);
  assert.equal(report.remainingRedistributionGap, 100);
  assert.ok(codes(report).includes('obtain-explicit-redistribution-yes'));

  const cc0 = analyzeLedger({
    entries: [fixture({ id: 'cc0', redistribution: undefined, license: { spdx: 'CC0' } })],
  });
  assert.equal(cc0.redistributionYes, 1);
  assert.equal(cc0.bundleReady, 1);
});

test('loadPassed、dynamicPassed、approved 分别计数，互不推断', () => {
  const report = summarize([
    fixture({ id: 'load', sha256: sha('load'), loadPassed: true, dynamicPassed: false, reviewStatus: 'pending' }),
    fixture({ id: 'dynamic', sha256: sha('dynamic'), loadPassed: false, dynamicStatus: 'passed', reviewStatus: 'pending' }),
    fixture({ id: 'approved-only', sha256: sha('approved'), reviewStatus: 'approved', status: 'approved' }),
  ]);

  assert.equal(report.uniqueVrma, 3);
  assert.equal(report.loadPassed, 1);
  assert.equal(report.dynamicPassed, 1);
  assert.equal(report.approved, 1);
  assert.equal(report.bundleReady, 1);
  const approvedOnly = report.assets.find((asset) => asset.sourceIds.includes('approved-only'));
  assert.equal(approvedOnly.loadPassed, false);
  assert.equal(approvedOnly.dynamicPassed, false);
  assert.equal(approvedOnly.approved, true);

  const notReviewed = summarize([
    fixture({ id: 'status-only', reviewStatus: undefined, status: 'approved', sha256: sha('status-only') }),
  ]);
  assert.equal(notReviewed.approved, 0);
  assert.equal(notReviewed.bundleReady, 0);
});

test('仅转换或加载通过不虚增 acquired', () => {
  const report = summarize([
    fixture({ id: 'converted-only', sha256: sha('converted-only'), downloadStatus: undefined, converted: true }),
    fixture({ id: 'loaded-only', sha256: sha('loaded-only'), downloadStatus: undefined, loadPassed: true }),
  ]);
  assert.equal(report.uniqueVrma, 2);
  assert.equal(report.acquired, 0);
  assert.equal(report.converted, 1);
  assert.equal(report.loadPassed, 1);
});

test('不足目标时按 uniqueVrma 与 redistributionYes 分别输出缺口，支持自定义 target', () => {
  const entries = Array.from({ length: 3 }, (_, index) => fixture({
    id: `clip-${index}`,
    sha256: sha(`target-${index}`),
    redistribution: index === 0 ? 'yes' : 'unknown',
    reviewStatus: index === 0 ? 'approved' : 'pending',
  }));
  const report = analyzeLedger(entries);
  assert.equal(report.target, 100);
  assert.equal(report.uniqueVrma, 3);
  assert.equal(report.remainingToTarget, 97);
  assert.equal(report.redistributionYes, 1);
  assert.equal(report.remainingRedistributionGap, 99);
  assert.equal(report.bundleReady, 1);
  assert.equal(report.remainingBundleReadyGap, 99);

  const custom = analyzeLedger(entries, { target: 10 });
  assert.equal(custom.remainingToTarget, 7);
  assert.equal(custom.remainingRedistributionGap, 9);
  assert.equal(custom.remainingBundleReadyGap, 9);
  assert.throws(() => analyzeLedger(entries, { target: 0 }), /大于等于 1/);
});

test('数组与 assets/items/entries/rows 包装均可读取，歧义包装拒绝', () => {
  const entry = fixture({ sha256: sha('wrapper') });
  for (const key of ['assets', 'items', 'entries', 'rows']) {
    const report = analyzeLedger({ [key]: [entry] });
    assert.equal(report.candidates, 1, key);
    assert.equal(report.uniqueVrma, 1, key);
  }
  assert.equal(analyzeLedger([entry]).candidates, 1);
  assert.throws(() => extractEntries({ assets: [entry], rows: [entry] }), /多个候选数组/);
  assert.throws(() => extractEntries({ clips: [entry] }), /缺少/);
  assert.throws(() => extractEntries({ assets: {} }), /必须是数组/);
});

test('来源证据不完整或同来源 ID 对应不同 hash 时不进入 bundleReady/实际数量', () => {
  const missingUrl = summarize([
    fixture({ id: 'no-url', sha256: sha('no-url'), sourceUrl: undefined }),
  ]);
  assert.equal(missingUrl.uniqueVrma, 1);
  assert.equal(missingUrl.bundleReady, 0);
  assert.equal(missingUrl.missingSource, 1);
  assert.deepEqual(missingUrl.sourceIssues[0].reasons, ['missing-source-url']);

  const missingProvider = summarize([
    fixture({ id: 'no-provider', source: undefined, sha256: sha('no-provider') }),
  ]);
  assert.deepEqual(missingProvider.sourceIssues[0].reasons, ['missing-source']);

  const missingSourceId = summarize([
    fixture({ id: undefined, sourceId: undefined, sha256: sha('no-source-id') }),
  ]);
  assert.deepEqual(missingSourceId.sourceIssues[0].reasons, ['missing-source-id']);

  const conflict = summarize([
    fixture({ id: 'same-source-id', sha256: sha('hash-a') }),
    fixture({ id: 'same-source-id', sha256: sha('hash-b') }),
  ]);
  assert.equal(conflict.sourceHashConflicts, 1);
  assert.equal(conflict.ambiguousHashSourceGroups, 1);
  assert.equal(conflict.uniqueVrma, 0);
  assert.equal(conflict.acquired, 0);
  assert.equal(conflict.bundleReady, 0);
  assert.equal(conflict.remainingToTarget, 100);
});

test('CLI 参数必须显式给路径，target 默认为 100 且只接受整数', () => {
  assert.throws(() => parseCliArgs([]), LedgerInputError);
  assert.deepEqual(parseCliArgs(['ledger.json']), { inputPath: 'ledger.json', target: 100, help: false });
  assert.equal(parseCliArgs(['ledger.json', '--target=25']).target, 25);
  assert.equal(parseCliArgs(['--target', '40', 'ledger.json']).target, 40);
  assert.equal(parseCliArgs(['--help']).help, true);
  assert.throws(() => parseCliArgs(['ledger.json', '--target=nope']), /整数/);
  assert.throws(() => parseCliArgs(['a.json', 'b.json']), /一次只能/);
  assert.throws(() => parseCliArgs(['ledger.json', '--unknown']), /未知参数/);
});

test('不同来源的相同 clip ID 不因名称相同而合并', () => {
  const report = summarize([
    fixture({ id: 'Idle', source: 'Source A', sourceUrl: 'https://a.test/Idle', sha256: sha('source-a-idle') }),
    fixture({ id: 'Idle', source: 'Source B', sourceUrl: 'https://b.test/Idle', sha256: sha('source-b-idle') }),
  ]);
  assert.equal(report.uniqueVrma, 2);
  assert.equal(report.duplicates, 0);
  assert.equal(report.sourceHashConflicts, 0);
});

test('CLI 无参数输出用法到 stderr 并退出 2；--help 输出到 stdout', () => {
  const cli = fileURLToPath(new URL('./vrma-ledger.mjs', import.meta.url));
  const missing = spawnSync(process.execPath, [cli], { encoding: 'utf8' });
  assert.equal(missing.status, 2);
  assert.equal(missing.stdout, '');
  assert.match(missing.stderr, /缺少显式 ledger/);
  assert.match(missing.stderr, /用法/);

  const help = spawnSync(process.execPath, [cli, '--help'], { encoding: 'utf8' });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /用法/);
  assert.equal(help.stderr, '');

  const missingFile = fileURLToPath(new URL('./__a3_missing_fixture__.json', import.meta.url));
  const invalid = spawnSync(process.execPath, [cli, missingFile], { encoding: 'utf8' });
  assert.equal(invalid.status, 2);
  assert.equal(invalid.stdout, '');
  assert.match(invalid.stderr, /无法读取输入路径/);
});
