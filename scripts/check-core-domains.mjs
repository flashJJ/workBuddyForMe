#!/usr/bin/env node
/**
 * v7.70 ARC-02：core 运行时域依赖门禁。
 * - 从 packages/core/src 的文件系统扫描运行时 import（排除 import type/export type 与测试）；
 * - 生成“源域 -> 目标域”边集；存量边冻结在 scripts/.core-domain-deps-baseline.json；
 * - 新增边必须登记到 exceptions（reason + reviewBy），到期自动失败；只减不增；
 * - scripts/.core-domain-layers.json 定义域分层允许矩阵：新登记边若从低层指向高层，
 *   必须显式标记 matrixException: true 并经评审；
 * - 允许矩阵必须带 review 评审记录（reviewedAt/reviewedBy/scope/conclusion/reviewBy），
 *   reviewBy 到期即失败（ARC-02 评审确认）；
 * - 存量低层→高层违规边必须逐条登记在 baseline.legacyMatrixExceptions（reason+reviewBy），
 *   缺失/到期/陈旧均失败（存量债务显式化，到期清理或复审）。
 * 用法：
 *   node scripts/check-core-domains.mjs           # 门禁
 *   node scripts/check-core-domains.mjs --update  # 重新生成基线（仅允许在清理存量后执行）
 *   node scripts/check-core-domains.mjs --list    # 打印当前边与 SCC
 *   node scripts/check-core-domains.mjs --self-test
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { confirmManualUpdate } from './manual-update-guard.mjs';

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

const REVIEW_FIELDS = ['reviewedAt', 'reviewedBy', 'scope', 'conclusion', 'reviewBy'];

/** 允许矩阵评审记录校验（ARC-02）：字段齐全且未到 reviewBy；返回错误列表。 */
export function matrixReviewErrors(review, version) {
  if (!review || typeof review !== 'object' || Array.isArray(review)) {
    return ['允许矩阵缺少 review 评审记录（reviewedAt/reviewedBy/scope/conclusion/reviewBy）'];
  }
  const errors = [];
  for (const field of REVIEW_FIELDS) {
    if (typeof review[field] !== 'string' || review[field].trim() === '') errors.push(`允许矩阵 review 缺少 ${field}`);
  }
  if (typeof review.reviewBy === 'string' && review.reviewBy.trim() !== '' && versionAtLeast(version, review.reviewBy)) {
    errors.push(`允许矩阵评审已到期（reviewBy ${review.reviewBy}），须复审并更新 reviewBy`);
  }
  return errors;
}

/** 存量低层→高层违规边（domain→domain；root 出口不纳入分层矩阵）。 */
export function legacyMatrixViolations(legacyEdges, ranks) {
  const violations = [];
  for (const edge of legacyEdges ?? []) {
    const [from, to] = String(edge).split(' -> ');
    if (!from || !to || from === '(root)' || to === '(root)') continue;
    if (!ranks.has(from) || !ranks.has(to)) continue;
    if (!edgeAllowedByMatrix(ranks, from, to)) violations.push(edge);
  }
  return violations.sort();
}

/** 存量违规债务登记校验（ARC-02）：缺失/空理由/缺 reviewBy/到期/陈旧。 */
export function legacyDebtErrors(violations, registered, version) {
  const errors = [];
  const entries = registered && typeof registered === 'object' && !Array.isArray(registered) ? registered : {};
  const violationSet = new Set(violations);
  for (const edge of violations) {
    const entry = entries[edge];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      errors.push(`存量矩阵违规边未登记评审：${edge}`);
      continue;
    }
    if (typeof entry.reason !== 'string' || entry.reason.trim() === '') errors.push(`存量矩阵违规边缺少 reason：${edge}`);
    if (typeof entry.reviewBy !== 'string' || entry.reviewBy.trim() === '') {
      errors.push(`存量矩阵违规边缺少 reviewBy：${edge}`);
    } else if (versionAtLeast(version, entry.reviewBy)) {
      errors.push(`存量矩阵违规边已到 reviewBy：${edge}（${entry.reviewBy}），须清理或复审`);
    }
  }
  for (const edge of Object.keys(entries)) {
    if (!violationSet.has(edge)) errors.push(`legacyMatrixExceptions 登记陈旧：${edge} 已不是存量矩阵违规边`);
  }
  return errors;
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
  const goodReview = { reviewedAt: '2027-01-02', reviewedBy: 'arch', scope: 's', conclusion: 'c', reviewBy: 'v7.80' };
  check(matrixReviewErrors(goodReview, '7.70.0').length === 0, '完整且未到期评审记录应通过');
  check(matrixReviewErrors({ ...goodReview, conclusion: '' }, '7.70.0').some((e) => e.includes('conclusion')), '缺 conclusion 应报错');
  check(matrixReviewErrors(goodReview, '7.80.0').some((e) => e.includes('到期')), 'reviewBy 到期应报错');
  check(matrixReviewErrors(undefined, '7.70.0').length > 0, '缺评审记录应报错');
  const debtViolations = legacyMatrixViolations(['orch -> infra', 'infra -> orch', '(root) -> orch', 'domain -> domain'], ranks);
  check(
    debtViolations.length === 1 && debtViolations[0] === 'infra -> orch',
    `应只识别低层→高层存量违规边，实际 ${debtViolations.join(',')}`,
  );
  const debtMap = { 'infra -> orch': { reason: 'r', reviewBy: '7.80' } };
  check(legacyDebtErrors(debtViolations, debtMap, '7.70.0').length === 0, '已登记未到期债务应通过');
  check(legacyDebtErrors(debtViolations, {}, '7.70.0').some((e) => e.includes('未登记评审')), '应检出未登记违规边');
  check(
    legacyDebtErrors(debtViolations, { 'infra -> orch': { reason: '', reviewBy: '7.80' } }, '7.70.0').some((e) =>
      e.includes('缺少 reason'),
    ),
    '应检出缺 reason',
  );
  check(legacyDebtErrors(debtViolations, debtMap, '7.80.0').some((e) => e.includes('已到 reviewBy')), '应检出债务到期');
  check(legacyDebtErrors([], debtMap, '7.70.0').some((e) => e.includes('陈旧')), '应检出陈旧债务登记');
  console.log('core-domains 允许矩阵自测通过（同层/降层/升层/root/异常豁免/评审记录/违规存量债务）');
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
    confirmManualUpdate({ script: 'scripts/check-core-domains.mjs', targets: [BASELINE_PATH] });
    const existing = fs.existsSync(BASELINE_PATH) ? JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8')) : null;
    const { ranks: updateRanks } = loadLayerRanks();
    const existingExceptions = (existing?.exceptions ?? []).filter((entry) => edges.has(entry.edge));
    const exceptionEdges = new Set(existingExceptions.map((entry) => entry.edge));
    const legacyEdges = [...edges.keys()].filter((key) => !exceptionEdges.has(key)).sort();
    const existingDebt = existing?.legacyMatrixExceptions ?? {};
    const legacyMatrixExceptions = {};
    for (const edge of legacyMatrixViolations(legacyEdges, updateRanks)) {
      if (existingDebt[edge]) legacyMatrixExceptions[edge] = existingDebt[edge];
    }
    const baseline = {
      version: 1,
      generatedAt: new Date().toISOString(),
      note: 'core 运行时域依赖存量边（ARC-02）。新增边必须先在 exceptions 登记 reason/reviewBy；存量只减不增；低层→高层的存量违规边逐条登记在 legacyMatrixExceptions（reason+reviewBy，到期须清理或复审）；--update 保留现有 exceptions 与已评审债务，仅剔除已消失的边。',
      legacyEdges,
      exceptions: existingExceptions,
      legacyMatrixExceptions,
    };
    fs.writeFileSync(BASELINE_PATH, `${JSON.stringify(baseline, null, 2)}\n`, 'utf8');
    console.log(
      `已写入基线：${baseline.legacyEdges.length} 条存量边 + ${baseline.exceptions.length} 条例外 + ` +
        `${Object.keys(baseline.legacyMatrixExceptions).length} 条已评审违规债务；最大域 SCC ${sccs[0]?.length ?? 0}`,
    );
    return;
  }
  if (!fs.existsSync(BASELINE_PATH)) {
    console.error('缺少 scripts/.core-domain-deps-baseline.json；先运行 node scripts/check-core-domains.mjs --update');
    process.exit(2);
  }
  const baseline = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));
  const legacy = new Set(baseline.legacyEdges ?? []);
  const { data: layersData, ranks } = loadLayerRanks();
  const graphDomains = [...new Set([...edges.keys()].flatMap((key) => key.split(' -> ')))];
  const unassigned = graphDomains.filter((domain) => domain !== '(root)' && !ranks.has(domain)).sort();
  if (unassigned.length > 0) {
    console.error(`core 域分层表缺少域：${unassigned.join(', ')}`);
    console.error('处理：在 scripts/.core-domain-layers.json 为新域登记分层后再运行门禁。');
    process.exit(1);
  }
  const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
  const reviewErrors = matrixReviewErrors(layersData.review, version);
  if (reviewErrors.length > 0) {
    console.error('core 域允许矩阵评审校验失败（ARC-02）');
    for (const error of reviewErrors) console.error(`  - ${error}`);
    console.error('处理：在 scripts/.core-domain-layers.json 更新 review（reviewedAt/reviewedBy/scope/conclusion/reviewBy）。');
    process.exit(1);
  }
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
  const violations = legacyMatrixViolations(baseline.legacyEdges ?? [], ranks);
  const debtErrors = legacyDebtErrors(violations, baseline.legacyMatrixExceptions, version);
  if (debtErrors.length > 0) {
    console.error('core 域存量矩阵违规边评审校验失败（ARC-02）');
    for (const error of debtErrors) console.error(`  - ${error}`);
    console.error('处理：在 scripts/.core-domain-deps-baseline.json 的 legacyMatrixExceptions 登记 reason+reviewBy（到期须清理或复审；陈旧登记须删除）。');
    process.exit(1);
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
  const legacyList = baseline.legacyEdges ?? [];
  const rootCount = legacyList.filter((key) => String(key).startsWith('(root) -> ')).length;
  const debtCount = violations.length;
  const compliantCount = legacyList.length - rootCount - debtCount;
  console.log(
    `core 域依赖检查通过：运行时边 ${edges.size}（基线 ${legacyList.length}：root 出口 ${rootCount} / 合规存量 ${compliantCount} / ` +
      `低层→高层已评审债务 ${debtCount}，已清理 ${removed}），最大域 SCC ${sccs[0]?.length ?? 0}，新增未登记边 0，` +
      `允许矩阵校验通过（${ranks.size} 域，评审 ${layersData.review?.reviewedAt}，下次复审 ${layersData.review?.reviewBy}）`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--self-test')) selfTest();
  else main();
}
