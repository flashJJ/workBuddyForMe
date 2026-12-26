import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'report-dead-exports.mjs');

function writeFixture(dir, files) {
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  }
}

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbfm-dead-exports-'));
  writeFixture(dir, {
    'packages/shared/src/alpha.ts': [
      'export function usedFn(): number { return 1; }',
      'export function deadFn(): number { return 2; }',
      'export type DeadType = string;',
      'export const internalOnly = 1;',
      'export function useInternal(): number { return internalOnly; }',
      'export function testedFn(): number { return 3; }',
      '',
    ].join('\n'),
    'packages/shared/src/forward-source.ts': 'export function forwardedFn(): number { return 4; }\n',
    'packages/shared/src/index.ts': "export * from './alpha';\nexport { forwardedFn } from './forward-source';\n",
    'packages/shared/src/alpha.test.ts': 'export function testFileExport(): number { return 6; }\n',
    'packages/shared/src/types.d.ts': 'export interface IgnoredDecl { a: string }\n',
    'packages/core/src/text-ref.ts': 'export function dynamicRefFn(): number { return 5; }\n',
    'scripts/probe.mjs': "const name = 'dynamicRefFn';\nexport default name;\n",
    'apps/web/src/consumer.ts': [
      "import { usedFn, useInternal } from '@wbfm/shared';",
      'void (usedFn() + useInternal());',
      '',
    ].join('\n'),
    'apps/web/src/consumer.test.ts': [
      "import { testedFn } from '../../packages/shared/src/alpha';",
      'export const testValue = testedFn();',
      '',
    ].join('\n'),
    // 报告与清理方案文档会列出符号名，默认不应计入引用面
    'docs/plan/v7.36/dead-exports-report.md': '# 死代码只读报告\n\n| `deadFn` | `DeadType` | `forwardedFn` |\n',
    'docs/plan/v7.36/dead-exports-cleanup-plan.md': '清理 `DeadType`、`deadFn`、`forwardedFn`。\n',
  });
  return dir;
}

function run(dir, ...args) {
  const result = spawnSync(process.execPath, [SCRIPT, '--root', dir, ...args], { encoding: 'utf8' });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

test('死代码报告：分类 zero-ref / self-only / test-only 并处理转发与动态字符串引用', () => {
  const dir = fixture();
  try {
    const { code, stdout, stderr } = run(dir, '--json');
    assert.equal(code, 0, stderr);
    const report = JSON.parse(stdout);
    const names = (list) => list.map((item) => item.name).sort();

    assert.equal(report.summary.exportedSymbols, 8);
    assert.deepEqual(names(report.suspects.zeroRef), ['DeadType', 'deadFn', 'forwardedFn']);
    assert.deepEqual(names(report.suspects.selfOnly), ['internalOnly']);
    assert.deepEqual(names(report.suspects.testOnly), ['testedFn']);

    const byName = (list, name) => list.find((item) => item.name === name);
    assert.equal(byName(report.suspects.zeroRef, 'deadFn').line, 2);
    assert.equal(byName(report.suspects.zeroRef, 'DeadType').kind, 'type');
    assert.equal(byName(report.suspects.zeroRef, 'DeadType').starReexported, true);
    assert.equal(byName(report.suspects.zeroRef, 'forwardedFn').namedForwarded, true);
    assert.equal(byName(report.suspects.zeroRef, 'forwardedFn').starReexported, false);
    // 脚本字符串动态引用与测试文件/声明文件定义不进入候选
    assert.equal(report.suspects.zeroRef.some((item) => item.name === 'dynamicRefFn'), false);
    assert.equal(report.suspects.zeroRef.some((item) => item.name === 'testFileExport'), false);
    assert.equal(report.suspects.zeroRef.some((item) => item.name === 'IgnoredDecl'), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('死代码报告：--out 写出 Markdown 且只读不修改源码', () => {
  const dir = fixture();
  try {
    const before = fs.readFileSync(path.join(dir, 'packages/shared/src/alpha.ts'), 'utf8');
    const out = path.join(dir, 'test-results/dead-exports.md');
    const { code, stderr } = run(dir, '--out', out, '--top', '0');
    assert.equal(code, 0, stderr);
    const markdown = fs.readFileSync(out, 'utf8');
    assert.match(markdown, /# 死代码只读报告/);
    assert.match(markdown, /zero-ref（疑似未用导出/);
    assert.match(markdown, /`deadFn`/);
    assert.equal(fs.readFileSync(path.join(dir, 'packages/shared/src/alpha.ts'), 'utf8'), before);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('死代码报告：--out 目标与 --exclude 文档不计入引用面', () => {
  const outDir = fixture();
  try {
    const out = path.join(outDir, 'docs/reports/custom-dead.md');
    writeFixture(outDir, { 'docs/reports/custom-dead.md': '`deadFn` `DeadType`\n' });
    const self = run(outDir, '--out', out, '--json');
    assert.equal(self.code, 0, self.stderr);
    const selfNames = JSON.parse(self.stdout).suspects.zeroRef.map((item) => item.name);
    assert.ok(selfNames.includes('deadFn'));
    assert.ok(selfNames.includes('DeadType'));
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }

  const excludeDir = fixture();
  try {
    writeFixture(excludeDir, { 'docs/notes/mentions.md': '`forwardedFn`\n' });
    const excluded = run(excludeDir, '--json', '--exclude', 'docs/notes/mentions.md');
    assert.equal(excluded.code, 0, excluded.stderr);
    const excludedNames = JSON.parse(excluded.stdout).suspects.zeroRef.map((item) => item.name);
    assert.ok(excludedNames.includes('forwardedFn'));

    const plain = run(excludeDir, '--json');
    assert.equal(plain.code, 0, plain.stderr);
    const plainNames = JSON.parse(plain.stdout).suspects.zeroRef.map((item) => item.name);
    assert.equal(plainNames.includes('forwardedFn'), false);
  } finally {
    fs.rmSync(excludeDir, { recursive: true, force: true });
  }
});
