#!/usr/bin/env node
/**
 * v7.70 ARC-03：web feature 依赖矩阵门禁。
 *
 * - 扫描 apps/web/src/features 下的非测试 import（含 type import）→ feature→feature 依赖对；
 * - scripts/.feature-deps-allow.json 登记允许的矩阵对；
 * - 未在矩阵内的实际依赖必须冻结在 scripts/.feature-deps-baseline.json（带 reviewBy），
 *   新出现的未登记对失败；基线到期未收敛也失败；基线只减不增。
 *
 * 用法：
 *   node scripts/check-feature-deps.mjs [--list] [--root <dir>]
 *   node scripts/check-feature-deps.mjs --update   # 仅用于首次冻结或清理后下调基线
 *   node scripts/check-feature-deps.mjs --self-test
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ALLOW_REL = 'scripts/.feature-deps-allow.json';
const BASELINE_REL = 'scripts/.feature-deps-baseline.json';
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
  console.log('feature-deps 自测通过（允许矩阵/未登记/到期基线/清理计数）');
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
  if (process.argv.includes('--update')) {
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
      `${JSON.stringify({ version: 1, generatedAt: new Date().toISOString(), note: 'v7.70 ARC-03：矩阵外既有 feature→feature 依赖基线（带 reviewBy）；只减不增，新增未登记对由 check:feature-deps 拒绝。', legacyPairs }, null, 2)}\n`,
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
  if (process.argv.includes('--list')) {
    const allowed = expandAllow(allow);
    const legacy = new Set((baseline.legacyPairs ?? []).map((entry) => entry.pair));
    for (const pair of [...pairs.keys()].sort()) {
      console.log(`${pair} :: ${allowed.has(pair) ? 'allowed' : legacy.has(pair) ? 'legacy' : 'UNREGISTERED'}`);
    }
  }
  if (expired.length > 0) {
    console.error('feature-deps 门禁失败：基线依赖已到 reviewBy，需收敛或重新评审');
    for (const pair of expired) console.error(`  - ${pair}`);
    process.exit(1);
  }
  if (unregistered.length > 0) {
    console.error('feature-deps 门禁失败：出现矩阵外未登记的 feature→feature 依赖（ARC-03）');
    for (const pair of unregistered) {
      const files = [...(pairs.get(pair) ?? [])].slice(0, 3);
      console.error(`  - ${pair}（${files.join(', ')}${(pairs.get(pair)?.size ?? 0) > 3 ? ' 等' : ''}）`);
    }
    console.error('处理：优先改为经共享层/公开入口解耦，或在 scripts/.feature-deps-allow.json 登记并同步 docs；否则禁止新增未登记依赖。');
    process.exit(1);
  }
  const allowedSet = expandAllow(allow);
  const allowCount = allowedSet.size;
  const allowedActual = [...pairs.keys()].filter((pair) => allowedSet.has(pair)).length;
  console.log(
    `feature-deps check: PASS（实际 feature→feature 依赖 ${pairs.size} 对；矩阵允许实际 ${allowedActual}/${allowCount} 对；` +
      `基线冻结 ${(baseline.legacyPairs ?? []).length} 对，已清理 ${cleaned} 对；新增未登记 0）`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--self-test')) selfTest();
  else main();
}
