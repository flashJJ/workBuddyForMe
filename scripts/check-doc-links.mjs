#!/usr/bin/env node
/**
 * 文档本地链接门禁（v7.20）。
 *
 * 扫描 docs/**\/*.md 与根 README.md / AGENTS.md / CLAUDE.md 的相对链接；
 * 忽略 http(s)/mailto/file/tel/data 与纯锚点，跳过 ``` 围栏代码块。
 * 存量坏链记入 scripts/.doc-links-baseline.json（只降不升）。
 *
 * 用法：
 *   node scripts/check-doc-links.mjs            # 门禁（基线外坏链 -> exit 1）
 *   node scripts/check-doc-links.mjs --update   # 下调基线（有新增坏链时拒绝写入）
 *   node scripts/check-doc-links.mjs --report   # 列出全部当前坏链（不判失败）
 *   --json / --root <dir>
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { confirmManualUpdate } from './manual-update-guard.mjs';

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASELINE_REL = 'scripts/.doc-links-baseline.json';
const ROOT_DOCS = ['README.md', 'AGENTS.md', 'CLAUDE.md'];
const IGNORED = /^(?:https?:|mailto:|file:|tel:|data:|#)/i;
const LINK_INLINE = /\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/g;
const FENCE = /^\s*(?:```|~~~)/;

function parse(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) {
      args._.push(token);
      continue;
    }
    const key = token.slice(2);
    if (key === 'update' || key === 'confirm' || key === 'report' || key === 'json' || key === 'help') {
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

function gitFiles(root) {
  const result = spawnSync('git', ['-C', root, 'ls-files', '-z'], { encoding: 'utf8', maxBuffer: 128 * 1024 * 1024 });
  if (result.status !== 0) {
    console.error('无法读取 git 跟踪文件清单（需要在 Git 仓库内运行）');
    process.exit(1);
  }
  return result.stdout.split('\0').filter(Boolean);
}

function targetFiles(root) {
  return gitFiles(root)
    .filter((rel) => (rel.startsWith('docs/') && rel.endsWith('.md')) || ROOT_DOCS.includes(rel))
    .sort((a, b) => a.localeCompare(b, 'en'));
}

function cleanTarget(raw) {
  let target = raw.trim();
  if (target.startsWith('<') && target.endsWith('>')) target = target.slice(1, -1).trim();
  const cut = target.search(/[?#]/);
  return cut >= 0 ? target.slice(0, cut) : target;
}

function scanFile(root, rel) {
  const lines = fs.readFileSync(path.join(root, rel), 'utf8').split(/\r?\n/);
  let inFence = false;
  let total = 0;
  const broken = new Set();
  const check = (raw, lineNo) => {
    const rawTarget = cleanTarget(raw);
    if (!rawTarget || IGNORED.test(raw) || IGNORED.test(rawTarget)) return;
    total += 1;
    let decoded = rawTarget;
    try { decoded = decodeURIComponent(rawTarget); } catch { /* keep raw */ }
    const resolved = path.resolve(path.dirname(path.join(root, rel)), decoded);
    if (!fs.existsSync(resolved)) broken.add(`${rawTarget} (line ${lineNo})`);
  };
  lines.forEach((line, index) => {
    if (FENCE.test(line)) {
      inFence = !inFence;
      return;
    }
    if (inFence) return;
    LINK_INLINE.lastIndex = 0;
    let match;
    while ((match = LINK_INLINE.exec(line)) !== null) check(match[1], index + 1);
  });
  return { total, broken: [...broken].map((item) => ({ target: item.split(' (line ')[0], line: Number(/\((?:line )(\d+)\)$/.exec(item)?.[1] ?? 0) })) };
}

function scanAll(root) {
  const files = targetFiles(root);
  const broken = {};
  const lines = {};
  let totalLinks = 0;
  for (const rel of files) {
    const result = scanFile(root, rel);
    totalLinks += result.total;
    if (!result.broken.length) continue;
    const unique = [...new Set(result.broken.map((item) => item.target))].sort((a, b) => a.localeCompare(b, 'en'));
    broken[rel] = unique;
    lines[rel] = result.broken.sort((a, b) => a.line - b.line || a.target.localeCompare(b.target, 'en'));
  }
  return { files: files.length, totalLinks, broken, lines };
}

function baselinePath(root) {
  return path.join(root, BASELINE_REL);
}

function loadBaseline(root) {
  const file = baselinePath(root);
  if (!fs.existsSync(file)) return null;
  try {
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    console.error(`基线解析失败：${BASELINE_REL}`);
    process.exit(1);
  }
}

function diffAgainstBaseline(current, baseline) {
  const added = [];
  for (const [rel, targets] of Object.entries(current)) {
    const allowed = new Set(baseline?.[rel] || []);
    for (const target of targets) if (!allowed.has(target)) added.push(`${rel} -> ${target}`);
  }
  let fixed = 0;
  for (const [rel, targets] of Object.entries(baseline || {})) {
    const now = new Set(current[rel] || []);
    for (const target of targets) if (!now.has(target)) fixed += 1;
  }
  return { added: added.sort(), fixed };
}

function saveBaseline(root, current) {
  const sorted = Object.fromEntries(Object.entries(current).sort(([a], [b]) => a.localeCompare(b, 'en')));
  fs.mkdirSync(path.dirname(baselinePath(root)), { recursive: true });
  fs.writeFileSync(baselinePath(root), `${JSON.stringify(sorted, null, 2)}\n`, 'utf8');
}

const args = parse(process.argv.slice(2));
if (args.help) {
  console.log('用法: node scripts/check-doc-links.mjs [--update [--confirm]] [--report] [--json] [--root <dir>]');
  process.exit(0);
}
const root = path.resolve(args.root || DEFAULT_ROOT);
// GitHub 公开副本只保留 docs/roadmap；指向 docs/plan、blog 的内部链接不在公开副本内。
if (!fs.existsSync(path.join(root, 'docs', 'knowledge')) && fs.existsSync(path.join(root, 'docs', 'roadmap'))) {
  if (args.json) {
    console.log(JSON.stringify({
      ok: true, skipped: true, reason: '当前检出为公开副本（仅保留 docs/roadmap）',
    }, null, 2));
  } else {
    console.log('文档链接检查跳过：当前检出为公开副本（不含 docs/knowledge，仅保留 docs/roadmap）');
  }
  process.exit(0);
}
const scan = scanAll(root);
const brokenCount = Object.values(scan.broken).reduce((sum, list) => sum + list.length, 0);
const baseline = loadBaseline(root);

if (args.report) {
  if (args.json) {
    console.log(JSON.stringify({ files: scan.files, links: scan.totalLinks, broken: scan.broken }, null, 2));
  } else {
    console.log(`文档链接报告：文件 ${scan.files}，本地链接 ${scan.totalLinks}，坏链 ${brokenCount}`);
    for (const [rel, items] of Object.entries(scan.lines)) {
      for (const item of items) console.log(`- ${rel}:${item.line} -> ${item.target}`);
    }
  }
  process.exit(0);
}

if (args.update) {
  confirmManualUpdate({ script: 'scripts/check-doc-links.mjs', targets: [path.join(root, BASELINE_REL)] });
  if (baseline) {
    const { added } = diffAgainstBaseline(scan.broken, baseline);
    if (added.length) {
      console.error(`拒绝更新基线：存在 ${added.length} 条基线外新增坏链`);
      for (const item of added.slice(0, 40)) console.error(`  - ${item}`);
      process.exit(1);
    }
  }
  saveBaseline(root, scan.broken);
  console.log(`已更新文档链接基线：${brokenCount} 条（${Object.keys(scan.broken).length} 个文件）`);
  process.exit(0);
}

if (!baseline) {
  console.error(`缺少基线：${BASELINE_REL}；先运行 node scripts/check-doc-links.mjs --update`);
  process.exit(1);
}
const { added, fixed } = diffAgainstBaseline(scan.broken, baseline);
const report = {
  ok: added.length === 0,
  files: scan.files,
  links: scan.totalLinks,
  broken: brokenCount,
  baseline: Object.values(baseline).reduce((sum, list) => sum + list.length, 0),
  added,
  fixed,
};
if (args.json) {
  console.log(JSON.stringify(report, null, 2));
} else if (added.length) {
  console.error(`文档链接门禁失败：基线外新增 ${added.length} 条坏链`);
  for (const item of added.slice(0, 60)) console.error(`  - ${item}`);
} else {
  console.log(`文档链接检查通过：文件 ${scan.files}，本地链接 ${scan.totalLinks}，坏链 ${brokenCount}（均在基线内${fixed > 0 ? `，已减少 ${fixed} 条可运行 --update` : ''}）`);
}
process.exitCode = added.length ? 1 : 0;
