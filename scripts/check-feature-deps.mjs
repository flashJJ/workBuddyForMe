#!/usr/bin/env node
/**
 * v7.70 ARC-03：web feature 依赖矩阵门禁。
 *
 * - 扫描 apps/web/src/features 下的非测试 import（含 type import）→ feature→feature 依赖对；
 * - scripts/.feature-deps-allow.json 登记允许的矩阵对；
 * - 未在矩阵内的实际依赖必须冻结在 scripts/.feature-deps-baseline.json（带 reviewBy），
 *   新出现的未登记对失败；基线到期未收敛也失败；基线只减不增。
 * - docs/architecture.md §10.2 的矩阵表格必须与 allow（rows + reasons）及 feature
 *   目录逐行一致：全量 feature 全覆盖、目标与理由不漂移（v7.70 起）。
 * - feature 级依赖环（SCC）必须登记在 allow.cycles（带 reason）并与 §10.2 生成环表一致；
 *   未登记环、登记失效或文档漂移均失败（ARC-03 收尾）。
 *
 * 用法：
 *   node scripts/check-feature-deps.mjs [--list] [--root <dir>]
 *   node scripts/check-feature-deps.mjs --update   # 仅用于首次冻结或清理后下调基线
 *   node scripts/check-feature-deps.mjs --print-doc # 打印 §10.2 表格
 *   node scripts/check-feature-deps.mjs --write-doc # 按 allow 重写 §10.2 表格（生成标记之间）
 *   node scripts/check-feature-deps.mjs --self-test
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isPublicMirror } from './public-mirror.mjs';
import { confirmManualUpdate } from './manual-update-guard.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ALLOW_REL = 'scripts/.feature-deps-allow.json';
const BASELINE_REL = 'scripts/.feature-deps-baseline.json';
const DOC_REL = 'docs/architecture.md';
const DOC_START = '<!-- feature-deps-matrix:start -->';
const DOC_END = '<!-- feature-deps-matrix:end -->';
const DOC_CYCLES_START = '<!-- feature-cycles:start -->';
const DOC_CYCLES_END = '<!-- feature-cycles:end -->';
const NO_TARGET = '—';
const EXT = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'];
const IMPORT_RES = [
  /(?:^|\n)\s*import\s+(?:type\s+)?(?:[\s\S]*?)\s+from\s+['"]([^'"]+)['"]/g,
  /(?:^|\n)\s*import\s+['"]([^'"]+)['"]/g,
  /(?:^|\n)\s*export\s+(?:type\s+)?(?:\*|\{[\s\S]*?\})\s+from\s+['"]([^'"]+)['"]/g,
  /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
];

function isTestFile(file) {
  return /__tests__|\.test\.|\.spec\.|__mocks__/.test(file);
}

function walkWebFiles(dir, acc = []) {
  if (!fs.existsSync(dir)) return acc;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'coverage') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkWebFiles(full, acc);
    else if (/\.(ts|tsx)$/.test(entry.name) && !/\.d\.ts$/.test(entry.name)) acc.push(full);
  }
  return acc;
}

function existsFile(root, rel) {
  try {
    return fs.statSync(path.join(root, rel)).isFile();
  } catch {
    return false;
  }
}

function tryResolve(root, base) {
  for (const ext of ['', ...EXT]) if (existsFile(root, base + ext)) return base + ext;
  for (const ext of EXT) if (existsFile(root, `${base}/index${ext}`)) return `${base}/index${ext}`;
  return null;
}

function resolveSpec(root, fromRel, spec) {
  const from = path.posix.normalize(fromRel);
  if (spec.startsWith('@/')) return tryResolve(root, `apps/web/src/${spec.slice(2)}`);
  if (spec.startsWith('.')) {
    return tryResolve(root, path.posix.normalize(path.posix.join(path.posix.dirname(from), spec)));
  }
  return null;
}

function featureOf(rel) {
  const match = rel.match(/^apps\/web\/src\/features\/([^/]+)\//);
  return match ? match[1] : null;
}

/** 扫描实际 feature→feature 依赖对（含 type import；排除测试文件）。 */
export function scanFeaturePairs(root) {
  const files = walkWebFiles(path.join(root, 'apps', 'web', 'src', 'features'))
    .map((file) => path.relative(root, file).split(path.sep).join('/'))
    .filter((rel) => !isTestFile(rel));
  const pairs = new Map();
  for (const file of files) {
    const fromFeature = featureOf(file);
    if (!fromFeature) continue;
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    for (const re of IMPORT_RES) {
      re.lastIndex = 0;
      let match;
      while ((match = re.exec(text))) {
        const target = resolveSpec(root, file, match[1]);
        if (!target) continue;
        const toFeature = featureOf(target);
        if (!toFeature || toFeature === fromFeature) continue;
        const key = `${fromFeature} -> ${toFeature}`;
        if (!pairs.has(key)) pairs.set(key, new Set());
        pairs.get(key).add(file);
      }
    }
  }
  return pairs;
}

function versionTuple(value) {
  return String(value).replace(/^v/, '').split(/[.-]/).slice(0, 3).map((part) => Number.parseInt(part, 10) || 0);
}

function versionAtLeast(current, required) {
  const a = versionTuple(current);
  const b = versionTuple(required);
  for (let i = 0; i < 3; i += 1) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  return true;
}

function expandAllow(allow) {
  const set = new Set();
  for (const [from, targets] of Object.entries(allow.rows ?? {})) {
    for (const target of targets ?? []) set.add(`${from} -> ${target}`);
  }
  return set;
}

function listFeatureDirs(root) {
  const dir = path.join(root, 'apps', 'web', 'src', 'features');
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

/** 由 allow（rows + reasons）与实际 feature 目录生成全量文档矩阵行（无允许目标显示 —）。 */
export function buildDocRows(allow, features) {
  const rows = allow.rows ?? {};
  const reasons = allow.reasons ?? {};
  return [...features].sort().map((source) => {
    const targets = [...(rows[source] ?? [])].sort();
    return {
      source,
      targets,
      reason: targets.length > 0 ? String(reasons[source] ?? '').trim() : NO_TARGET,
    };
  });
}

/** 生成 §10.2 Markdown 表格（全量 feature；— 表示无允许的跨域依赖）。 */
export function renderDocTable(rows) {
  const lines = ['| 来源 | 允许目标 | 理由 |', '|---|---|---|'];
  for (const row of rows) {
    const targets = row.targets.length > 0 ? row.targets.map((target) => `\`${target}\``).join('、') : NO_TARGET;
    lines.push(`| \`${row.source}\` | ${targets} | ${row.reason || NO_TARGET} |`);
  }
  return lines.join('\n');
}

/** 解析 docs/architecture.md §10.2 的矩阵表格（优先取生成标记之间，兼容无标记旧文档）。 */
export function parseDocMatrix(markdown) {
  const start = markdown.indexOf(DOC_START);
  const end = markdown.indexOf(DOC_END);
  let block = null;
  if (start >= 0 && end > start) block = markdown.slice(start + DOC_START.length, end);
  else {
    const section = markdown.match(/###\s*10\.2[^\n]*\n([\s\S]*?)(?=\n###\s|\n##\s|$)/);
    if (!section) return null;
    block = section[1];
  }
  const rows = [];
  for (const raw of block.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line.startsWith('|')) continue;
    const cells = line.replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim());
    if (cells.length < 3) continue;
    if (cells[0] === '来源' || /^[-: ]+$/.test(cells[0])) continue;
    const source = cells[0].replace(/`/g, '').trim();
    if (!source) continue;
    const targets = cells[1] === NO_TARGET ? [] : [...cells[1].matchAll(/`([^`]+)`/g)].map((match) => match[1]).sort();
    rows.push({ source, targets, reason: cells[2].trim() });
  }
  return rows;
}

/** 校验 allow（rows + reasons）与 feature 目录一致性：未知源/目标、自依赖、空目标行、缺/陈旧理由。 */
export function validateAllowMatrix(allow, features) {
  const errors = [];
  const featureSet = new Set(features);
  const rows = allow.rows ?? {};
  const reasons = allow.reasons ?? {};
  for (const [source, targets] of Object.entries(rows)) {
    if (!featureSet.has(source)) errors.push(`允许矩阵登记了不存在的 feature 源：${source}`);
    if (!Array.isArray(targets) || targets.length === 0) {
      errors.push(`允许矩阵源 ${source} 的目标为空，请删除该行`);
      continue;
    }
    for (const target of targets) {
      if (!featureSet.has(target)) errors.push(`允许矩阵登记了不存在的 feature 目标：${source} -> ${target}`);
      if (target === source) errors.push(`允许矩阵不应包含自依赖：${source} -> ${target}`);
    }
    if (typeof reasons[source] !== 'string' || reasons[source].trim().length === 0) {
      errors.push(`允许矩阵源 ${source} 缺少 reasons 登记理由`);
    }
  }
  for (const source of Object.keys(reasons)) {
    if (!rows[source]) errors.push(`reasons 中存在无对应允许行的陈旧理由：${source}`);
  }
  return errors;
}

/** 计算 feature 级依赖环（Tarjan SCC；返回规模 >1 的环，按规模降序、成员字典序）。 */
export function computeFeatureCycles(pairKeys) {
  const edges = new Map();
  const nodes = new Set();
  for (const pair of pairKeys) {
    const [from, to] = String(pair).split(' -> ');
    if (!from || !to) continue;
    nodes.add(from);
    nodes.add(to);
    if (!edges.has(from)) edges.set(from, new Set());
    edges.get(from).add(to);
  }
  let index = 0;
  const stack = [];
  const onStack = new Set();
  const indices = new Map();
  const low = new Map();
  const cycles = [];
  const strong = (node) => {
    indices.set(node, index);
    low.set(node, index);
    index += 1;
    stack.push(node);
    onStack.add(node);
    for (const next of edges.get(node) ?? []) {
      if (!indices.has(next)) {
        strong(next);
        low.set(node, Math.min(low.get(node), low.get(next)));
      } else if (onStack.has(next)) {
        low.set(node, Math.min(low.get(node), indices.get(next)));
      }
    }
    if (low.get(node) === indices.get(node)) {
      const comp = [];
      let member;
      do {
        member = stack.pop();
        onStack.delete(member);
        comp.push(member);
      } while (member !== node);
      if (comp.length > 1) cycles.push(comp.sort());
    }
  };
  for (const node of [...nodes].sort()) if (!indices.has(node)) strong(node);
  return cycles.sort((a, b) => b.length - a.length || a[0].localeCompare(b[0]));
}

/** 校验 allow.cycles 登记合法性：id 唯一、成员存在且字典序、至少 2 个、reason 非空、成员不跨环重复。 */
export function validateAllowCycles(allow, features) {
  const errors = [];
  const featureSet = new Set(features);
  const cycles = Array.isArray(allow.cycles) ? allow.cycles : [];
  const seenIds = new Set();
  const seenFeatures = new Map();
  for (const cycle of cycles) {
    const id = String(cycle?.id ?? '').trim();
    const members = Array.isArray(cycle?.features) ? cycle.features : [];
    if (!id) errors.push('允许环缺少 id');
    else if (seenIds.has(id)) errors.push(`允许环 id 重复：${id}`);
    seenIds.add(id);
    if (members.length < 2) errors.push(`允许环 ${id || '(无 id)'} 至少需要 2 个 feature`);
    for (const feature of members) {
      if (!featureSet.has(feature)) errors.push(`允许环 ${id || '(无 id)'} 登记了不存在的 feature：${feature}`);
      if (seenFeatures.has(feature)) errors.push(`允许环 ${id} 与 ${seenFeatures.get(feature)} 重复登记 feature：${feature}`);
      seenFeatures.set(feature, id);
    }
    if (typeof cycle?.reason !== 'string' || cycle.reason.trim().length === 0) {
      errors.push(`允许环 ${id || '(无 id)'} 缺少 reason`);
    }
    const sorted = [...new Set(members)].sort();
    if (members.join(', ') !== sorted.join(', ')) errors.push(`允许环 ${id} 的 features 须按字典序去重登记`);
  }
  return errors;
}

/** 对比实际 feature 级环与 allow.cycles：未登记环、已失效/成员变化的登记均报错。 */
export function diffCycleRegistration(actualCycles, allow) {
  const errors = [];
  const declared = (allow.cycles ?? []).map((cycle) => ({
    id: cycle.id,
    features: [...(cycle.features ?? [])].sort(),
  }));
  const declaredByKey = new Map(declared.map((cycle) => [cycle.features.join(', '), cycle]));
  const actualKeys = new Set();
  for (const cycle of actualCycles) {
    const sorted = [...cycle].sort();
    const key = sorted.join(', ');
    actualKeys.add(key);
    if (!declaredByKey.has(key)) {
      errors.push(`出现未登记的 feature 级依赖环（${sorted.length} 个 feature）：${sorted.join('、')}`);
    }
  }
  for (const cycle of declared) {
    if (!actualKeys.has(cycle.features.join(', '))) {
      errors.push(`允许环 ${cycle.id} 与实际依赖图不一致（可能已消除或成员变化）：${cycle.features.join('、')}`);
    }
  }
  return errors;
}

/** 生成 §10.2 feature 级允许环表格。 */
export function renderCycleDoc(cycles) {
  const lines = ['| # | 规模 | web feature | 说明 |', '|---|---:|---|---|'];
  for (const cycle of cycles) {
    const features = cycle.features.map((feature) => `\`${feature}\``).join('、');
    lines.push(`| ${cycle.id} | ${cycle.features.length} | ${features} | ${cycle.reason} |`);
  }
  return lines.join('\n');
}

/** 解析 docs/architecture.md §10.2 的 feature 级允许环表格（生成标记之间）。 */
export function parseCycleDoc(markdown) {
  const start = markdown.indexOf(DOC_CYCLES_START);
  const end = markdown.indexOf(DOC_CYCLES_END);
  if (start < 0 || end < 0 || end < start) return null;
  const block = markdown.slice(start + DOC_CYCLES_START.length, end);
  const rows = [];
  for (const raw of block.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line.startsWith('|')) continue;
    const cells = line.replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim());
    if (cells.length < 4) continue;
    if (cells[0] === '#' || /^[-: ]+$/.test(cells[0])) continue;
    const features = [...cells[2].matchAll(/`([^`]+)`/g)].map((match) => match[1]);
    rows.push({ id: cells[0], size: Number.parseInt(cells[1], 10) || 0, features, reason: cells[3] });
  }
  return rows;
}

/** 校验环表与 allow.cycles：id 集合、成员、规模、理由逐项一致。 */
export function diffCycleDoc(allow, docCycles) {
  if (!docCycles) return ['docs/architecture.md §10.2 缺少 feature 级允许环表格或生成标记'];
  const errors = [];
  const declared = allow.cycles ?? [];
  const declaredIds = new Set(declared.map((cycle) => cycle.id));
  const docById = new Map(docCycles.map((row) => [row.id, row]));
  for (const row of docCycles) {
    if (!declaredIds.has(row.id)) errors.push(`允许环文档登记了未在 allow.cycles 中的环：${row.id}`);
  }
  for (const cycle of declared) {
    const actual = docById.get(cycle.id);
    if (!actual) {
      errors.push(`允许环文档缺少：${cycle.id}`);
      continue;
    }
    const want = [...cycle.features].sort();
    if (actual.features.join(', ') !== want.join(', ')) errors.push(`允许环文档成员漂移：${cycle.id}`);
    else if (actual.size !== want.length) errors.push(`允许环文档规模漂移：${cycle.id}`);
    else if (actual.reason !== cycle.reason) errors.push(`允许环文档理由漂移：${cycle.id}`);
  }
  return errors;
}

/** 对比生成矩阵与文档表格：缺失行、多余/重复行、目标漂移、理由漂移。 */
export function diffDocMatrix(allow, features, docRows) {
  if (!docRows) return ['docs/architecture.md 缺少 §10.2 依赖矩阵表格或生成标记'];
  const errors = [];
  const expected = buildDocRows(allow, features);
  const expectedBySource = new Map(expected.map((row) => [row.source, row]));
  const seen = new Set();
  for (const row of docRows) {
    if (seen.has(row.source)) errors.push(`文档矩阵存在重复行：${row.source}`);
    seen.add(row.source);
    if (!expectedBySource.has(row.source)) errors.push(`文档矩阵包含不在 feature 目录中的源：${row.source}`);
  }
  for (const row of expected) {
    const actual = docRows.find((entry) => entry.source === row.source);
    if (!actual) {
      errors.push(`文档矩阵缺少 feature 行：${row.source}`);
      continue;
    }
    const want = row.targets.join(', ') || NO_TARGET;
    const got = actual.targets.join(', ') || NO_TARGET;
    if (want !== got) errors.push(`文档矩阵目标漂移：${row.source} 文档 [${got}] ≠ 允许矩阵 [${want}]`);
    else if (row.targets.length > 0 && actual.reason !== row.reason) errors.push(`文档矩阵理由漂移：${row.source}`);
    else if (row.targets.length === 0 && actual.reason !== NO_TARGET) {
      errors.push(`文档矩阵无目标行的理由应为 ${NO_TARGET}：${row.source}`);
    }
  }
  return errors;
}

/** 纯分类：返回新增未登记、基线到期、基线清理数。 */
export function classifyPairs(pairKeys, allow, baseline, version) {
  const allowed = expandAllow(allow);
  const legacy = new Map((baseline.legacyPairs ?? []).map((entry) => [entry.pair, entry]));
  const unregistered = [];
  const expired = [];
  for (const pair of [...pairKeys].sort()) {
    if (allowed.has(pair)) continue;
    const entry = legacy.get(pair);
    if (!entry) {
      unregistered.push(pair);
      continue;
    }
    if (!entry.reviewBy || versionAtLeast(version, entry.reviewBy)) expired.push(pair);
  }
  const cleaned = [...legacy.keys()].filter((pair) => !pairKeys.has(pair)).length;
  return { unregistered, expired, cleaned };
}

function selfTest() {
  const allow = { rows: { a: ['b'] } };
  const baseline = {
    legacyPairs: [
      { pair: 'c -> d', reviewBy: '7.72', reason: 'legacy' },
      { pair: 'e -> f', reviewBy: '7.71', reason: 'expired' },
    ],
  };
  const check = (condition, message) => {
    if (!condition) throw new Error(`feature-deps 自测失败：${message}`);
  };
  const result = classifyPairs(new Set(['a -> b', 'c -> d', 'e -> f', 'g -> h']), allow, baseline, '7.70.0');
  check(result.unregistered.includes('g -> h') && result.unregistered.length === 1, '应只检出新增未登记对');
  check(result.expired.length === 0, '未到期基线不应报错');
  const expired = classifyPairs(new Set(['a -> b', 'e -> f']), allow, baseline, '7.72.0');
  check(expired.expired.includes('e -> f'), '到期基线应报错');
  check(expired.cleaned === 1, '已消失的旧基线应计入清理');

  // v7.70：文档矩阵同步（全量 feature 覆盖 + 目标/理由漂移）
  const matrixFeatures = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
  const matrixAllow = { rows: { a: ['b'], c: ['d'] }, reasons: { a: 'a 复用 b', c: 'c 复用 d' } };
  const matrixRows = buildDocRows(matrixAllow, matrixFeatures);
  check(matrixRows.length === matrixFeatures.length, '文档矩阵应覆盖全量 feature');
  check(matrixRows.find((row) => row.source === 'e').targets.length === 0, '无允许目标的行 target 应为空');
  check(renderDocTable(matrixRows).includes('| `a` | `b` | a 复用 b |'), '生成的表格行格式不正确');
  const parsed = parseDocMatrix(`${DOC_START}\n${renderDocTable(matrixRows)}\n${DOC_END}`);
  check(diffDocMatrix(matrixAllow, matrixFeatures, parsed).length === 0, '自生成文档矩阵应通过校验');
  check(
    diffDocMatrix(matrixAllow, matrixFeatures, parsed.filter((row) => row.source !== 'a')).some((e) =>
      e.includes('缺少 feature 行：a'),
    ),
    '应检出文档缺少行',
  );
  check(
    diffDocMatrix(matrixAllow, matrixFeatures, [...parsed, { source: 'ghost', targets: [], reason: NO_TARGET }]).some((e) =>
      e.includes('不在 feature 目录中的源：ghost'),
    ),
    '应检出文档多余行',
  );
  check(
    diffDocMatrix(
      matrixAllow,
      matrixFeatures,
      parsed.map((row) => (row.source === 'a' ? { ...row, targets: ['e'] } : row)),
    ).some((e) => e.includes('目标漂移：a')),
    '应检出目标漂移',
  );
  check(
    diffDocMatrix(
      matrixAllow,
      matrixFeatures,
      parsed.map((row) => (row.source === 'a' ? { ...row, reason: '旧理由' } : row)),
    ).some((e) => e.includes('理由漂移：a')),
    '应检出理由漂移',
  );
  check(
    validateAllowMatrix({ rows: { a: ['b'] }, reasons: {} }, matrixFeatures).some((e) => e.includes('缺少 reasons')),
    '应检出允许矩阵缺少理由',
  );
  check(
    validateAllowMatrix({ rows: { a: ['zzz'] }, reasons: { a: 'x' } }, matrixFeatures).some((e) =>
      e.includes('不存在的 feature 目标'),
    ),
    '应检出允许矩阵未知目标',
  );

  // ARC-03 收尾：feature 级允许环（SCC）机械化
  const cycleKeys = new Set(['a -> b', 'b -> a', 'c -> d', 'd -> c', 'c -> e']);
  const actualCycles = computeFeatureCycles(cycleKeys);
  check(actualCycles.length === 2, `应识别 2 个 feature 级环，实际 ${actualCycles.length}`);
  check(actualCycles.some((cycle) => cycle.join(',') === 'a,b'), '应识别 a↔b 环');
  check(actualCycles.some((cycle) => cycle.join(',') === 'c,d'), '应识别 c↔d 环');
  const cycleAllow = {
    rows: { a: ['b'], b: ['a'], c: ['d'], d: ['c'] },
    reasons: { a: 'x', b: 'x', c: 'x', d: 'x' },
    cycles: [
      { id: 'F1', features: ['a', 'b'], reason: 'a 与 b 互引' },
      { id: 'F2', features: ['c', 'd'], reason: 'c 与 d 互引' },
    ],
  };
  const cycleFeatures = ['a', 'b', 'c', 'd', 'e', 'f'];
  check(validateAllowCycles(cycleAllow, cycleFeatures).length === 0, '合法允许环应通过校验');
  check(diffCycleRegistration(actualCycles, cycleAllow).length === 0, '已登记允许环应通过校验');
  check(
    diffCycleRegistration(
      computeFeatureCycles(new Set(['a -> b', 'b -> a', 'c -> d', 'd -> c', 'e -> f', 'f -> e'])),
      cycleAllow,
    ).some((e) => e.includes('未登记')),
    '应检出未登记的 feature 级环',
  );
  check(
    diffCycleRegistration(computeFeatureCycles(new Set(['a -> b', 'b -> a'])), cycleAllow).some((e) =>
      e.includes('F2'),
    ),
    '应检出已失效的允许环登记',
  );
  check(
    validateAllowCycles({ cycles: [{ id: 'F1', features: ['a', 'a'], reason: 'x' }] }, ['a']).length > 0,
    '应检出允许环成员不足/重复',
  );
  check(
    validateAllowCycles({ cycles: [{ id: 'F1', features: ['a', 'b'], reason: '' }] }, cycleFeatures).some((e) =>
      e.includes('缺少 reason'),
    ),
    '应检出允许环缺少理由',
  );
  const cycleDoc = `${DOC_CYCLES_START}\n${renderCycleDoc(cycleAllow.cycles)}\n${DOC_CYCLES_END}`;
  check(diffCycleDoc(cycleAllow, parseCycleDoc(cycleDoc)).length === 0, '自生成允许环文档应通过校验');
  check(
    diffCycleDoc(cycleAllow, parseCycleDoc(cycleDoc.replace('a 与 b 互引', '旧理由'))).some((e) =>
      e.includes('理由漂移'),
    ),
    '应检出允许环文档理由漂移',
  );
  console.log('feature-deps 自测通过（允许矩阵/未登记/到期基线/清理计数/文档矩阵漂移/feature 级允许环）');
}

function main() {
  const rootFlag = process.argv.indexOf('--root');
  const root = rootFlag >= 0 && process.argv[rootFlag + 1] ? path.resolve(process.argv[rootFlag + 1]) : ROOT;
  const allowPath = path.join(root, ALLOW_REL);
  const baselinePath = path.join(root, BASELINE_REL);
  if (!fs.existsSync(allowPath)) {
    console.error(`缺少 ${ALLOW_REL}；先建立 feature 允许矩阵`);
    process.exit(2);
  }
  const allow = JSON.parse(fs.readFileSync(allowPath, 'utf8'));
  const pairs = scanFeaturePairs(root);
  const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  const features = listFeatureDirs(root);
  const docPath = path.join(root, DOC_REL);
  if (process.argv.includes('--print-doc')) {
    console.log(renderDocTable(buildDocRows(allow, features)));
    return;
  }
  if (process.argv.includes('--write-doc')) {
    if (!fs.existsSync(docPath)) {
      console.error(`缺少 ${DOC_REL}`);
      process.exit(2);
    }
    const doc = fs.readFileSync(docPath, 'utf8');
    const start = doc.indexOf(DOC_START);
    const end = doc.indexOf(DOC_END);
    const cyclesStart = doc.indexOf(DOC_CYCLES_START);
    const cyclesEnd = doc.indexOf(DOC_CYCLES_END);
    if (start < 0 || end < start) {
      console.error(`docs/architecture.md 缺少生成标记（${DOC_START} / ${DOC_END}）`);
      process.exit(2);
    }
    if (cyclesStart < 0 || cyclesEnd < cyclesStart) {
      console.error(`docs/architecture.md 缺少允许环生成标记（${DOC_CYCLES_START} / ${DOC_CYCLES_END}）`);
      process.exit(2);
    }
    const table = renderDocTable(buildDocRows(allow, features));
    const cycleTable = renderCycleDoc(allow.cycles ?? []);
    let next = `${doc.slice(0, cyclesStart + DOC_CYCLES_START.length)}\n${cycleTable}\n${doc.slice(cyclesEnd)}`;
    next = `${next.slice(0, start + DOC_START.length)}\n${table}\n${next.slice(end)}`;
    fs.writeFileSync(docPath, next, 'utf8');
    console.log(
      `已同步 docs/architecture.md §10.2 依赖矩阵：${features.length} 源 / ${expandAllow(allow).size} 对允许目标 / ` +
        `${(allow.cycles ?? []).length} 个 feature 级允许环`,
    );
    return;
  }
  if (process.argv.includes('--update')) {
    confirmManualUpdate({ script: 'scripts/check-feature-deps.mjs', targets: [baselinePath] });
    const allowed = expandAllow(allow);
    const existing = fs.existsSync(baselinePath)
      ? new Map((JSON.parse(fs.readFileSync(baselinePath, 'utf8')).legacyPairs ?? []).map((entry) => [entry.pair, entry]))
      : new Map();
    const legacyPairs = [...pairs.keys()]
      .filter((pair) => !allowed.has(pair))
      .sort()
      .map((pair) => existing.get(pair) ?? {
        pair,
        reviewBy: '7.72',
        reason: '审计前既有未登记 feature 依赖，冻结待收敛；只减不增',
      });
    fs.writeFileSync(
      baselinePath,
      `${JSON.stringify({ version: 1, generatedAt: new Date().toISOString(), note: 'ARC-03：矩阵外临时冻结的 feature→feature 依赖基线（带 reviewBy，只减不增）；存量 41 对已逐对评审登记进允许矩阵，当前为空；新增未登记对由 check:feature-deps 拒绝。', legacyPairs }, null, 2)}\n`,
      'utf8',
    );
    console.log(`已写入 feature 依赖基线：${legacyPairs.length} 对（允许矩阵 ${allowed.size} 对）`);
    return;
  }
  if (!fs.existsSync(baselinePath)) {
    console.error(`缺少 ${BASELINE_REL}；先运行 node scripts/check-feature-deps.mjs --update`);
    process.exit(2);
  }
  const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
  const { unregistered, expired, cleaned } = classifyPairs(new Set(pairs.keys()), allow, baseline, version);
  const matrixErrors = validateAllowMatrix(allow, features);
  const docText = fs.existsSync(docPath) ? fs.readFileSync(docPath, 'utf8') : '';
  // 公开副本只保留 docs/roadmap：没有 §10.2 文档表可校验，仅跳过文档漂移，代码侧矩阵/基线照常阻断。
  const docSkipped = isPublicMirror(root) && !fs.existsSync(docPath);
  if (docSkipped) console.log('feature-deps: 公开副本无 docs/architecture.md，跳过 §10.2 文档表格校验');
  const docErrors = docSkipped ? [] : diffDocMatrix(allow, features, parseDocMatrix(docText));
  const cycles = computeFeatureCycles(pairs.keys());
  const cycleMatrixErrors = validateAllowCycles(allow, features);
  const cycleRegistrationErrors = diffCycleRegistration(cycles, allow);
  const cycleDocErrors = docSkipped ? [] : diffCycleDoc(allow, parseCycleDoc(docText));
  if (process.argv.includes('--list')) {
    const allowed = expandAllow(allow);
    const legacy = new Set((baseline.legacyPairs ?? []).map((entry) => entry.pair));
    for (const pair of [...pairs.keys()].sort()) {
      console.log(`${pair} :: ${allowed.has(pair) ? 'allowed' : legacy.has(pair) ? 'legacy' : 'UNREGISTERED'}`);
    }
  }
  let failed = false;
  if (expired.length > 0) {
    console.error('feature-deps 门禁失败：基线依赖已到 reviewBy，需收敛或重新评审');
    for (const pair of expired) console.error(`  - ${pair}`);
    failed = true;
  }
  if (unregistered.length > 0) {
    console.error('feature-deps 门禁失败：出现矩阵外未登记的 feature→feature 依赖（ARC-03）');
    for (const pair of unregistered) {
      const files = [...(pairs.get(pair) ?? [])].slice(0, 3);
      console.error(`  - ${pair}（${files.join(', ')}${(pairs.get(pair)?.size ?? 0) > 3 ? ' 等' : ''}）`);
    }
    console.error('处理：优先改为经共享层/公开入口解耦，或在 scripts/.feature-deps-allow.json 登记并同步 docs；否则禁止新增未登记依赖。');
    failed = true;
  }
  if (matrixErrors.length > 0) {
    console.error('feature-deps 门禁失败：允许矩阵与 feature 目录/理由不一致（ARC-03）');
    for (const error of matrixErrors) console.error(`  - ${error}`);
    failed = true;
  }
  if (docErrors.length > 0) {
    console.error('feature-deps 门禁失败：docs/architecture.md §10.2 依赖矩阵与允许矩阵漂移（ARC-03）');
    for (const error of docErrors) console.error(`  - ${error}`);
    console.error('处理：运行 node scripts/check-feature-deps.mjs --write-doc 按 allow 同步文档表格，并复核矩阵变更是否经过评审。');
    failed = true;
  }
  if (cycleMatrixErrors.length > 0) {
    console.error('feature-deps 门禁失败：allow.cycles 允许环登记不合法（ARC-03）');
    for (const error of cycleMatrixErrors) console.error(`  - ${error}`);
    failed = true;
  }
  if (cycleRegistrationErrors.length > 0) {
    console.error('feature-deps 门禁失败：feature 级依赖环与 allow.cycles 登记不一致（ARC-03）');
    for (const error of cycleRegistrationErrors) console.error(`  - ${error}`);
    console.error('处理：优先解耦新环；确需保留的环在 scripts/.feature-deps-allow.json 的 cycles 登记 features 与 reason，再运行 --write-doc 同步文档。');
    failed = true;
  }
  if (cycleDocErrors.length > 0) {
    console.error('feature-deps 门禁失败：docs/architecture.md §10.2 feature 级允许环文档与 allow.cycles 漂移（ARC-03）');
    for (const error of cycleDocErrors) console.error(`  - ${error}`);
    console.error('处理：运行 node scripts/check-feature-deps.mjs --write-doc 按 allow 同步文档矩阵与允许环表。');
    failed = true;
  }
  if (failed) process.exit(1);
  const allowedSet = expandAllow(allow);
  const allowCount = allowedSet.size;
  const allowedActual = [...pairs.keys()].filter((pair) => allowedSet.has(pair)).length;
  const allowedSources = Object.keys(allow.rows ?? {}).length;
  const cycleSummary =
    cycles.length === 0
      ? '无 feature 级环'
      : `feature 级环 ${cycles.length} 个（${cycles
          .map((cycle) => {
            const key = [...cycle].sort().join(', ');
            const entry = (allow.cycles ?? []).find(
              (item) => [...(item.features ?? [])].sort().join(', ') === key,
            );
            return entry?.id ?? '?';
          })
          .join('/')}）均已登记`;
  console.log(
    `feature-deps check: PASS（实际 feature→feature 依赖 ${pairs.size} 对；矩阵允许实际 ${allowedActual}/${allowCount} 对；` +
      `基线冻结 ${(baseline.legacyPairs ?? []).length} 对，已清理 ${cleaned} 对；新增未登记 0；` +
      `${cycleSummary}；文档矩阵同步 ${features.length} 源（其中 ${allowedSources} 源有允许目标））`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--self-test')) selfTest();
  else main();
}
