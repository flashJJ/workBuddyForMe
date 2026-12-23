#!/usr/bin/env node
// WorkBuddyForMe 文档知识索引 CLI（零第三方依赖）。
// 命令：build [--check] | query | digest | expand | refresh | check
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAP_MARKER, renderMap } from './lib/map.mjs';
import { expandIndex, refreshIndex } from './lib/lifecycle.mjs';
import { loadIndex } from './lib/index-store.mjs';
import { loadTaxonomy, MAP_REL, validateTaxonomy } from './lib/taxonomy.mjs';
import { evaluate } from './lib/validate.mjs';

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const REPEATABLE = new Set(['category', 'tag', 'version', 'status', 'kind']);
const BOOLEAN = new Set(['check', 'json', 'help']);

function parse(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) {
      args._.push(token);
      continue;
    }
    const key = token.slice(2);
    if (BOOLEAN.has(key)) {
      args[key] = true;
      continue;
    }
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) fail(`缺少参数值：--${key}`);
    i += 1;
    if (REPEATABLE.has(key)) {
      args[key] = Array.isArray(args[key]) ? [...args[key], value] : [value];
    } else {
      args[key] = value;
    }
  }
  return args;
}

function fail(message, code = 1) {
  console.error(message);
  process.exit(code);
}

function mapFile(root) {
  return path.join(root, MAP_REL);
}

function mapErrors(root, tax, index) {
  const file = mapFile(root);
  if (!fs.existsSync(file)) return ['map_stale: docs/knowledge/map.md 不存在，运行 build 生成'];
  const current = fs.readFileSync(file, 'utf8');
  if (!current.includes(MAP_MARKER)) return ['map_stale: docs/knowledge/map.md 缺少生成标记'];
  const expected = renderMap(index, tax);
  return current === expected ? [] : ['map_stale: docs/knowledge/map.md 与索引不一致，运行 build 重新生成'];
}

function filterEntries(entries, args) {
  return entries.filter((entry) => {
    if (args.category && !args.category.includes(entry.category)) return false;
    if (args.tag && !args.tag.some((tag) => (entry.tags || []).includes(tag))) return false;
    if (args.version && !args.version.includes(entry.version || '')) return false;
    if (args.status && !args.status.includes(entry.status)) return false;
    if (args.kind && !args.kind.includes(entry.kind)) return false;
    return true;
  }).slice(0, Number(args.limit) > 0 ? Number(args.limit) : 20);
}

function cmdBuild(root, args) {
  const tax = loadTaxonomy(root);
  const index = loadIndex(root);
  const { errors, stats } = evaluate(root, tax, index);
  if (errors.length) return reportErrors(errors, args);
  const rendered = renderMap(index, tax);
  const file = mapFile(root);
  if (args.check) {
    if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== rendered) {
      return reportErrors(['map_stale: docs/knowledge/map.md 与索引不一致，运行 build 重新生成'], args);
    }
    console.log(`knowledge-index build --check: PASS（entries=${stats.entries}，covered=${stats.covered}）`);
    return 0;
  }
  fs.writeFileSync(file, rendered, 'utf8');
  console.log(`knowledge-index build: OK（entries=${stats.entries}，covered=${stats.covered}，map=${MAP_REL}）`);
  return 0;
}

function cmdCheck(root, args) {
  // GitHub 公开副本不包含 docs/（仅保留 docs/roadmap），知识索引只存在于私有仓库。
  if (!fs.existsSync(path.join(root, 'docs', 'knowledge'))) {
    console.log('knowledge-index check: SKIP（未包含 docs/knowledge，公开副本）');
    return 0;
  }
  const tax = loadTaxonomy(root);
  const index = loadIndex(root);
  const { errors, stats } = evaluate(root, tax, index);
  const all = [...errors, ...mapErrors(root, tax, index)];
  if (args.json) {
    console.log(JSON.stringify({ ok: all.length === 0, stats, errorCount: all.length, errors: all }, null, 2));
    return all.length ? 1 : 0;
  }
  if (all.length) return reportErrors(all, args);
  console.log(`knowledge-index check: PASS（entries=${stats.entries}，covered=${stats.covered}）`);
  return 0;
}

function reportErrors(errors, args) {
  if (args.json) {
    console.log(JSON.stringify({ ok: false, errorCount: errors.length, errors }, null, 2));
    return 1;
  }
  console.error(`knowledge-index: FAILED（${errors.length} 项）`);
  for (const error of errors.slice(0, 80)) console.error(`- ${error}`);
  if (errors.length > 80) console.error(`- …其余 ${errors.length - 80} 项省略`);
  return 1;
}

function cmdExpand(root) {
  const tax = loadTaxonomy(root);
  const taxErrors = validateTaxonomy(tax);
  if (taxErrors.length) return reportErrors(taxErrors, {});
  const result = expandIndex(root, tax);
  console.log(`knowledge-index expand: ${result.changed ? `新增 ${result.added} 条` : '无缺口（幂等）'}，共 ${result.entries} 条`);
  return 0;
}

function cmdRefresh(root) {
  const result = refreshIndex(root);
  console.log(`knowledge-index refresh: 更新 ${result.changed} 条 sourceHash${result.orphans.length ? `，孤儿 ${result.orphans.length} 条` : ''}`);
  for (const orphan of result.orphans) console.error(`- orphan: ${orphan}`);
  return result.orphans.length ? 1 : 0;
}

function describe(entry) {
  return `- ${entry.path} | ${entry.title} | ${entry.category} | ${(entry.tags || []).join(',')}\n  ${entry.summary}`;
}

function cmdQuery(root, args) {
  const index = loadIndex(root);
  const hits = filterEntries(index.entries || [], args);
  if (args.json) {
    console.log(JSON.stringify({ count: hits.length, entries: hits }, null, 2));
    return 0;
  }
  console.log(`匹配 ${hits.length} 条（摘要只作导航，事实以原文为准）：`);
  for (const entry of hits) console.log(describe(entry));
  return 0;
}

function cmdDigest(root, args) {
  const index = loadIndex(root);
  const hits = filterEntries(index.entries || [], args);
  console.log(`# 文档摘要清单（${hits.length} 条）`);
  console.log('> 摘要只作导航，事实以原文为准。\n');
  for (const entry of hits) {
    console.log(`- **${entry.title}**（${entry.path}｜${entry.category}｜${(entry.tags || []).join('、')}）`);
    console.log(`  - ${entry.summary}`);
    for (const point of entry.keyPoints || []) console.log(`  - 要点：${point}`);
  }
  return 0;
}

const args = parse(process.argv.slice(2));
const command = args._[0] || (args.help ? 'help' : '');
const root = path.resolve(args.root || DEFAULT_ROOT);
let exitCode = 0;
try {
  if (command === 'build') exitCode = cmdBuild(root, args);
  else if (command === 'check') exitCode = cmdCheck(root, args);
  else if (command === 'expand') exitCode = cmdExpand(root);
  else if (command === 'refresh') exitCode = cmdRefresh(root);
  else if (command === 'query') exitCode = cmdQuery(root, args);
  else if (command === 'digest') exitCode = cmdDigest(root, args);
  else {
    console.log('用法: node scripts/knowledge/knowledge-index.mjs <build [--check]|query|digest|expand|refresh|check> [--root <dir>] [--json] [--category <id>] [--tag <id>] [--version <vX.Y>] [--status <s>] [--kind <k>] [--limit <n>]');
    exitCode = command === 'help' ? 0 : 1;
  }
} catch (error) {
  console.error(`knowledge-index: ${error.message}`);
  exitCode = 1;
}
process.exitCode = exitCode;
