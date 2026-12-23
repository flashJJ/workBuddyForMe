import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'check-agent-context.mjs');

const AGENTS_BASE = [
  '## 规则',
  '',
  '<!-- ABYSS_MEMORY_RULE_BEGIN -->',
  '- memory.search / memory.write',
  '<!-- ABYSS_MEMORY_RULE_END -->',
  '',
].join('\n');

function fixture(overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbfm-agent-context-'));
  const files = {
    'AGENTS.md': AGENTS_BASE,
    'CLAUDE.md': AGENTS_BASE,
    '.windsurfrules': '## 工具兼容\n\n- 简短规则。\n',
    ...overrides,
  };
  for (const [name, content] of Object.entries(files)) {
    if (content === null) continue;
    fs.writeFileSync(path.join(dir, name), content, 'utf8');
  }
  return dir;
}

function run(dir) {
  const result = spawnSync(process.execPath, [SCRIPT, '--root', dir, '--json'], { encoding: 'utf8' });
  return { code: result.status, report: JSON.parse(result.stdout) };
}

test('v7.17 check-agent-context 当前形态通过', () => {
  const result = run(fixture());
  assert.equal(result.code, 0);
  assert.equal(result.report.ok, true);
});

test('公开副本不含 Agent 入口文件时跳过而不是失败', () => {
  const dir = fixture({ 'AGENTS.md': null, 'CLAUDE.md': null, '.windsurfrules': null });
  const result = run(dir);
  assert.equal(result.code, 0);
  assert.equal(result.report.ok, true);
  assert.equal(result.report.skipped, true);
});

test('v7.17 超预算失败', () => {
  const tooLong = `${AGENTS_BASE}\n${'x'.repeat(6001)}\n`;
  const result = run(fixture({ 'AGENTS.md': tooLong }));
  assert.notEqual(result.code, 0);
  assert.match(result.report.errors.join('\n'), /AGENTS\.md: 超出预算/);
});

test('v7.17 规则块缺失/重复、重复标题与占位 Key 失败', () => {
  const result = run(fixture({
    'AGENTS.md': '## 规则\n\n没有规则块。\n',
    'CLAUDE.md': `## 规则\n\n## 规则\n\n${AGENTS_BASE}\n${AGENTS_BASE}`,
    '.windsurfrules': '## 工具兼容\n\n- REPLACE_WITH_ABYSS_API_KEY\n',
  }));
  assert.notEqual(result.code, 0);
  const text = result.report.errors.join('\n');
  assert.match(text, /AGENTS\.md: .*必须各出现 1 次/);
  assert.match(text, /CLAUDE\.md: .*必须各出现 1 次/);
  assert.match(text, /CLAUDE\.md: 重复二级标题「规则」/);
  assert.match(text, /\.windsurfrules: 出现占位密钥文本/);
});
