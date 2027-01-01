import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));

// 十一个静态门禁脚本内置 --self-test（v7.35 P0-1 起含白名单治理 / 陈旧基线 / 复核逾期自测）
const CASES = [
  ['check-file-lines.mjs', /maxLines\/reviewBy\/陈旧告警/],
  ['check-cycles.mjs', /陈旧基线检出/],
  ['check-patterns.mjs', /陈旧计数检出/],
  ['check-structure.mjs', /reviewBy 逾期 \+ 陈旧基线/],
  ['check-reference-coverage.mjs', /reference-coverage self-test 通过/],
  ['check-core-domains.mjs', /core-domains 允许矩阵自测通过/],
  ['check-feature-deps.mjs', /feature-deps 自测通过/],
  ['check-env-contract.mjs', /env-contract 自测通过/],
  ['check-route-db.mjs', /route-db 自测通过/],
  ['check-runtime-dedupe.mjs', /runtime-dedupe 自测通过/],
  ['check-web-bundle-budget.mjs', /web-bundle-budget 自测通过/],
];

for (const [name, expected] of CASES) {
  test(`${name} --self-test 通过`, () => {
    const result = spawnSync(process.execPath, [path.join(DIR, name), '--self-test'], { encoding: 'utf8' });
    assert.equal(result.status, 0, `${result.stdout}${result.stderr}`);
    assert.match(`${result.stdout}${result.stderr}`, expected);
  });
}
