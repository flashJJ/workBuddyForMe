#!/usr/bin/env node
// 入口上下文预算检查（v7.17，对齐星枢 P101 思路）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FILES = [
  { file: 'AGENTS.md', maxBytes: 6000, memoryBlock: true },
  { file: 'CLAUDE.md', maxBytes: 6000, memoryBlock: true },
  { file: '.windsurfrules', maxBytes: 2500, memoryBlock: false },
];
const MARK_BEGIN = 'ABYSS_MEMORY_RULE_BEGIN';
const MARK_END = 'ABYSS_MEMORY_RULE_END';
const PLACEHOLDER = /REPLACE_WITH_|YOUR_API_KEY/;

function parse(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) {
      args._.push(token);
      continue;
    }
    const key = token.slice(2);
    if (key === 'json' || key === 'help') {
      args[key] = true;
      continue;
    }
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) {
      console.error(`缺少参数值：--${key}`);
      process.exit(1);
    }
    args[key] = value;
    i += 1;
  }
  return args;
}

function occurrences(text, needle) {
  return text.split(needle).length - 1;
}

function checkFile(root, spec, errors, reports) {
  const full = path.join(root, spec.file);
  if (!fs.existsSync(full)) {
    errors.push(`${spec.file}: 文件不存在`);
    return;
  }
  const text = fs.readFileSync(full, 'utf8');
  const bytes = Buffer.byteLength(text, 'utf8');
  reports.push({ file: spec.file, bytes, maxBytes: spec.maxBytes, margin: spec.maxBytes - bytes });
  if (!text.trim()) errors.push(`${spec.file}: 文件为空`);
  if (bytes > spec.maxBytes) errors.push(`${spec.file}: 超出预算 ${bytes}/${spec.maxBytes} B`);
  if (spec.memoryBlock) {
    const begin = occurrences(text, MARK_BEGIN);
    const end = occurrences(text, MARK_END);
    if (begin !== 1 || end !== 1) {
      errors.push(`${spec.file}: ${MARK_BEGIN}/${MARK_END} 必须各出现 1 次（当前 ${begin}/${end}）`);
    } else {
      const start = text.indexOf(MARK_BEGIN);
      const stop = text.indexOf(MARK_END);
      if (stop < start) errors.push(`${spec.file}: 记忆规则块起止顺序错误`);
      else if (!text.slice(start + MARK_BEGIN.length, stop).trim()) errors.push(`${spec.file}: 记忆规则块内容为空`);
    }
  }
  const headings = new Map();
  for (const raw of text.split(/\r?\n/)) {
    const match = /^##\s+(.+?)\s*$/.exec(raw);
    if (!match) continue;
    headings.set(match[1], (headings.get(match[1]) || 0) + 1);
  }
  for (const [heading, count] of headings) {
    if (count > 1) errors.push(`${spec.file}: 重复二级标题「${heading}」×${count}`);
  }
  if (PLACEHOLDER.test(text)) errors.push(`${spec.file}: 出现占位密钥文本`);
}

const args = parse(process.argv.slice(2));
const root = path.resolve(args.root || DEFAULT_ROOT);
const errors = [];
const reports = [];
// GitHub 公开副本不包含 Agent 控制面入口文件（AGENTS.md/CLAUDE.md/.windsurfrules）。
if (FILES.every((spec) => !fs.existsSync(path.join(root, spec.file)))) {
  if (args.json) {
    console.log(JSON.stringify({
      ok: true, skipped: true, reason: '当前检出不含 Agent 入口文件（公开副本）', reports: [], errors: [],
    }, null, 2));
  } else {
    console.log('check-agent-context: SKIP（当前检出不含 Agent 入口文件，公开副本）');
  }
  process.exitCode = 0;
} else {
  for (const spec of FILES) checkFile(root, spec, errors, reports);
  if (args.json) {
    console.log(JSON.stringify({ ok: errors.length === 0, reports, errors }, null, 2));
  } else {
    for (const row of reports) {
      const status = row.bytes > row.maxBytes ? 'FAIL' : 'OK';
      console.log(`${status} ${row.file}: ${row.bytes}/${row.maxBytes} B（余量 ${row.margin}）`);
    }
    if (errors.length) {
      for (const error of errors) console.error(`- ${error}`);
      console.error(`check-agent-context: FAILED（${errors.length} 项）`);
    } else {
      console.log('check-agent-context: PASS');
    }
  }
  process.exitCode = errors.length ? 1 : 0;
}
