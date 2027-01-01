#!/usr/bin/env node
/**
 * v7.70 ARC-02：core 运行时域依赖门禁。
 * - 从 packages/core/src 的文件系统扫描运行时 import（排除 import type/export type 与测试）；
 * - 生成“源域 -> 目标域”边集；存量边冻结在 scripts/.core-domain-deps-baseline.json；
 * - 新增边必须登记到 exceptions（reason + reviewBy），到期自动失败；只减不增；
 * - scripts/.core-domain-layers.json 定义域分层允许矩阵：新登记边若从低层指向高层，
 *   必须显式标记 matrixException: true 并经评审；存量边不受矩阵约束。
 * 用法：
 *   node scripts/check-core-domains.mjs           # 门禁
 *   node scripts/check-core-domains.mjs --update  # 重新生成基线（仅允许在清理存量后执行）
 *   node scripts/check-core-domains.mjs --list    # 打印当前边与 SCC
 *   node scripts/check-core-domains.mjs --self-test
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CORE_SRC = path.join(ROOT, 'packages', 'core', 'src');
const BASELINE_PATH = path.join(ROOT, 'scripts', '.core-domain-deps-baseline.json');
const LAYERS_PATH = path.join(ROOT, 'scripts', '.core-domain-layers.json');
const EXT = ['', '.ts', '.tsx', '.js', '.mjs', '.cjs'];

function isTestFile(file) {
  return /__tests__|\.test\.|\.spec\.|__mocks__/.test(file);
}

function walk(dir, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'coverage') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, acc);
    else if (/\.(ts|tsx)$/.test(entry.name) && !/\.d\.ts$/.test(entry.name)) {
      const rel = path.relative(ROOT, full).split(path.sep).join('/');
      if (!isTestFile(rel)) acc.push(rel);
    }
  }
  return acc;
}

function existsFile(rel) {
  try { return fs.statSync(path.join(ROOT, rel)).isFile(); } catch { return false; }
}

function tryResolve(base) {
  for (const ext of EXT) if (existsFile(base + ext)) return base + ext;
  for (const ext of EXT) {
    const candidate = `${base}/index${ext}`;
    if (existsFile(candidate)) return candidate;
  }
  return null;
}

function resolveSpec(from, spec) {
  if (spec.startsWith('.')) {
    return tryResolve(path.posix.normalize(path.posix.join(path.posix.dirname(from), spec)));
  }
  if (spec.startsWith('@wbfm/core/')) {
    return tryResolve(`packages/core/src/${spec.slice('@wbfm/core/'.length)}`);
  }
  // @wbfm/core 根 barrel 自我引用不纳入域图（与审计口径一致，避免根 barrel 人为放大环）
  return null;
}

const IMPORT_RES = [
  /(?:^|\n)\s*import\s+(?:type\s+)?(?:[\s\S]*?)\s+from\s+['"]([^'"]+)['"]/g,
  /(?:^|\n)\s*import\s+['"]([^'"]+)['"]/g,
  /(?:^|\n)\s*export\s+(?:type\s+)?(?:\*|\{[\s\S]*?\})\s+from\s+['"]([^'"]+)['"]/g,
];

function domainOf(rel) {
  if (rel === 'packages/core/src/index.ts') return '(root)';
  const match = rel.match(/^packages\/core\/src\/([^/]+)\//);
  return match ? match[1] : null;
}

function buildGraph() {
  const files = walk(CORE_SRC);
  const edges = new Map(); // "a -> b" -> count
  for (const file of files) {
    const fromDomain = domainOf(file);
    if (!fromDomain) continue;
    let text;
    try { text = fs.readFileSync(path.join(ROOT, file), 'utf8'); } catch { continue; }
    for (const re of IMPORT_RES) {
      re.lastIndex = 0;
      let match;
      while ((match = re.exec(text))) {
        const statement = match[0];
        // import type / export type 仅类型依赖，不计入运行时域耦合
        if (/^\s*import\s+type\b/.test(statement) || /^\s*export\s+type\b/.test(statement)) continue;
        const target = resolveSpec(file, match[1]);
        if (!target) continue;
        const toDomain = domainOf(target);
        if (!toDomain || toDomain === fromDomain) continue;
        const key = `${fromDomain} -> ${toDomain}`;
        edges.set(key, (edges.get(key) ?? 0) + 1);
      }
    }
  }
  return edges;
}

function stronglyConnected(edges) {
  const nodes = new Set();
  const adjacency = new Map();
  for (const key of edges.keys()) {
    const [from, to] = key.split(' -> ');
    nodes.add(from); nodes.add(to);
    if (!adjacency.has(from)) adjacency.set(from, []);
    adjacency.get(from).push(to);
  }
  let index = 0;
  const indices = new Map(), low = new Map(), stack = [], onStack = new Set(), comps = [];
  const visit = (node) => {
    indices.set(node, index); low.set(node, index); index += 1;
    stack.push(node); onStack.add(node);
    for (const next of adjacency.get(node) ?? []) {
      if (!indices.has(next)) { visit(next); low.set(node, Math.min(low.get(node), low.get(next))); }
      else if (onStack.has(next)) low.set(node, Math.min(low.get(node), indices.get(next)));
    }
    if (low.get(node) === indices.get(node)) {
      const comp = []; let item;
      do { item = stack.pop(); onStack.delete(item); comp.push(item); } while (item !== node);
      if (comp.length > 1) comps.push(comp);
    }
  };
  for (const node of nodes) if (!indices.has(node)) visit(node);
  return comps;
}

function versionTuple(value) {
  return value.replace(/^v/, '').split(/[.-]/).slice(0, 3).map((part) => Number.parseInt(part, 10) || 0);
}

function versionAtLeast(current, required) {
  const a = versionTuple(current), b = versionTuple(required);
  for (let i = 0; i < 3; i += 1) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  return true;
}

function loadLayerRanks() {
  if (!fs.existsSync(LAYERS_PATH)) {
    console.error('缺少 scripts/.core-domain-layers.json；先定义 core 域分层允许矩阵');
    process.exit(2);
  }
  const data = JSON.parse(fs.readFileSync(LAYERS_PATH, 'utf8'));
  const ranks = new Map();
  for (const [name, layer] of Object.entries(data.layers ?? {})) {
    if (!Number.isInteger(layer?.rank)) {
      console.error(`core 域分层 ${name} 缺少整数 rank`);
      process.exit(2);
    }
    for (const domain of layer.domains ?? []) {
      if (ranks.has(domain)) {
        console.error(`core 域在分层表中重复登记：${domain}`);
        process.exit(2);
      }
      ranks.set(domain, layer.rank);
    }
  }
  return { data, ranks };
}

/** 高 rank 可依赖低 rank 或同 rank；root barrel 不纳入分层矩阵。未知域返回 false。 */
function edgeAllowedByMatrix(ranks, from, to) {
  if (from === '(root)' || to === '(root)') return true;
  if (!ranks.has(from) || !ranks.has(to)) return false;
  return ranks.get(to) <= ranks.get(from);
}

/** 返回 exception 的矩阵校验问题；null 表示合法。 */
function exceptionMatrixProblem(ranks, entry) {
  if (!entry || typeof entry.edge !== 'string' || !entry.edge.includes(' -> ')) {
    return 'edge 格式应为 "源域 -> 目标域"';
  }
  const [from, to] = entry.edge.split(' -> ').map((part) => part.trim());
  if (!from || !to) return 'edge 格式应为 "源域 -> 目标域"';
  if (from !== '(root)' && to !== '(root)') {
    const missing = [from, to].filter((domain) => !ranks.has(domain));
    if (missing.length > 0) return `引用了未分层域：${missing.join(', ')}`;
  }
  if (!edgeAllowedByMatrix(ranks, from, to) && entry.matrixException !== true) {
    return `矩阵不允许的低层→高层新增边（需登记 matrixException: true 并经架构评审）：${entry.edge}`;
  }
  if (typeof entry.reason !== 'string' || entry.reason.trim().length === 0) return 'exception 必须有 reason';
  if (typeof entry.reviewBy !== 'string' || entry.reviewBy.trim().length === 0) return 'exception 必须有 reviewBy';
  return null;
}

function selfTest() {
  const ranks = new Map([
    ['infra', 1],
    ['domain', 2],
    ['orch', 3],
  ]);
  const check = (condition, message) => {
    if (!condition) throw new Error(`允许矩阵自测失败：${message}`);
  };
  check(edgeAllowedByMatrix(ranks, 'orch', 'infra'), '高→低应允许');
  check(edgeAllowedByMatrix(ranks, 'domain', 'domain'), '同层应允许');
  check(!edgeAllowedByMatrix(ranks, 'infra', 'orch'), '低→高应拒绝');
  check(!edgeAllowedByMatrix(ranks, 'domain', 'unknown'), '未分层域应拒绝');
  check(edgeAllowedByMatrix(ranks, '(root)', 'orch'), 'root barrel 不受矩阵约束');
  check(exceptionMatrixProblem(ranks, { edge: 'orch -> infra', reason: 'r', reviewBy: '7.72' }) === null, '合规边应通过');
  check(
    /matrixException/.test(exceptionMatrixProblem(ranks, { edge: 'infra -> orch', reason: 'r', reviewBy: '7.72' }) ?? ''),
    '违规边缺少 matrixException 应报错',
  );
  check(
    exceptionMatrixProblem(ranks, { edge: 'infra -> orch', reason: '架构评审', reviewBy: '7.72', matrixException: true }) === null,
    '显式 matrixException 应能登记',
  );
  check(/reason/.test(exceptionMatrixProblem(ranks, { edge: 'orch -> infra', reason: '', reviewBy: '7.72' }) ?? ''), '缺 reason 应报错');
  console.log('core-domains 允许矩阵自测通过（同层/降层/升层/root/异常豁免）');
}

function main() {
  const edges = buildGraph();
  const sccs = stronglyConnected(edges).sort((a, b) => b.length - a.length);
  if (process.argv.includes('--list')) {
    console.log(`运行时 core 域边 ${edges.size} 条；最大域 SCC ${sccs[0]?.length ?? 0}（${(sccs[0] ?? []).sort().join(', ')}）`);
    for (const key of [...edges.keys()].sort()) console.log(key);
    return;
  }
  if (process.argv.includes('--update')) {
    const baseline = {
      version: 1,
      generatedAt: new Date().toISOString(),
      note: 'core 运行时域依赖存量边（ARC-02）。新增边必须先在 exceptions 登记 reason/reviewBy；存量只减不增。',
      legacyEdges: [...edges.keys()].sort(),
      exceptions: [],
    };
    fs.writeFileSync(BASELINE_PATH, `${JSON.stringify(baseline, null, 2)}\n`, 'utf8');
    console.log(`已写入基线：${baseline.legacyEdges.length} 条运行时域边；最大域 SCC ${sccs[0]?.length ?? 0}`);
    return;
  }
  if (!fs.existsSync(BASELINE_PATH)) {
    console.error('缺少 scripts/.core-domain-deps-baseline.json；先运行 node scripts/check-core-domains.mjs --update');
    process.exit(2);
  }
  const baseline = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));
  const legacy = new Set(baseline.legacyEdges ?? []);
  const { ranks } = loadLayerRanks();
  const graphDomains = [...new Set([...edges.keys()].flatMap((key) => key.split(' -> ')))];
  const unassigned = graphDomains.filter((domain) => domain !== '(root)' && !ranks.has(domain)).sort();
  if (unassigned.length > 0) {
    console.error(`core 域分层表缺少域：${unassigned.join(', ')}`);
    console.error('处理：在 scripts/.core-domain-layers.json 为新域登记分层后再运行门禁。');
    process.exit(1);
  }
  const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
  const exceptions = new Map();
  for (const entry of baseline.exceptions ?? []) {
    if (entry.reviewBy && versionAtLeast(version, entry.reviewBy)) {
      console.error(`[core-domains] 例外已到期：${entry.edge}（reviewBy ${entry.reviewBy}）`);
      process.exit(1);
    }
    const matrixProblem = exceptionMatrixProblem(ranks, entry);
    if (matrixProblem) {
      console.error(`[core-domains] 例外未通过矩阵校验：${entry.edge ?? '(missing edge)'} — ${matrixProblem}`);
      process.exit(1);
    }
    exceptions.set(entry.edge, entry);
  }
  const added = [...edges.keys()].filter((key) => !legacy.has(key) && !exceptions.has(key)).sort();
  if (added.length > 0) {
    console.error('core 域依赖门禁失败：出现未登记的运行时新增边（ARC-02）');
    for (const key of added) {
      const [from, to] = key.split(' -> ');
      const allowed = edgeAllowedByMatrix(ranks, from, to);
      const hint = allowed
        ? '矩阵允许，但仍须登记 reason/reviewBy'
        : '矩阵禁止；优先消除依赖，否则登记 matrixException:true 并经评审';
      console.error(`  - ${key}（${hint}）`);
    }
    console.error('处理：消除反向/跨层依赖，或在 scripts/.core-domain-deps-baseline.json 的 exceptions 登记 edge/reason/reviewBy（违规边加 matrixException:true）。');
    process.exit(1);
  }
  const removed = [...legacy].filter((key) => !edges.has(key)).length;
  console.log(
    `core 域依赖检查通过：运行时边 ${edges.size}（基线 ${legacy.size}，已清理 ${removed}），` +
      `最大域 SCC ${sccs[0]?.length ?? 0}，新增未登记边 0，允许矩阵校验通过（${ranks.size} 域）`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--self-test')) selfTest();
  else main();
}
