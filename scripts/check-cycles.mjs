#!/usr/bin/env node
/**
 * 循环依赖门禁（v2.16 M5）
 *
 * 扫描 apps/web/src、apps/desktop/src、packages/<pkg>/src，构建模块级 import 图，
 * 用 Tarjan 求强连通分量（SCC，规模 ≥2）。基线见 scripts/.cycles-baseline.json：
 * - SCC 模块集合与基线一致 → 存量，打印提示；
 * - 未登记的新 SCC → error，阻断。
 * - docs/architecture.md §10.6 的标题数量与表格（id + 规模）须与基线一致（v7.70）；
 *   公开副本（docs/ 仅保留 roadmap）没有内部文档，跳过该文档校验（见 public-mirror.mjs）。
 *
 * 用法：
 *   node scripts/check-cycles.mjs             # 常规检查
 *   node scripts/check-cycles.mjs --report    # 打印当前 SCC（生成基线用）
 *   node scripts/check-cycles.mjs --self-test # 内置自测
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isPublicMirror } from './public-mirror.mjs';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = join(SCRIPT_DIR, '..');
const BASELINE_NAME = '.cycles-baseline.json';
const DOC_NAME = 'architecture.md';
const IGNORED_DIR_NAMES = new Set(['node_modules', 'dist', '.next', 'out', 'coverage', 'release', '.turbo', 'test-results', 'playwright-report']);

function walk(dir, acc = []) {
  if (!existsSync(dir)) return acc;
  for (const entry of readdirSync(dir)) {
    if (IGNORED_DIR_NAMES.has(entry)) continue;
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, acc);
    else if ((entry.endsWith('.ts') || entry.endsWith('.tsx')) && !entry.endsWith('.d.ts')) acc.push(full);
  }
  return acc;
}

function toRel(root, file) {
  return relative(root, file).split(sep).join('/');
}

function resolveFile(base) {
  for (const candidate of [`${base}.ts`, `${base}.tsx`, join(base, 'index.ts')]) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function loadPackageExports(root) {
  const map = new Map();
  const packagesDir = join(root, 'packages');
  if (!existsSync(packagesDir)) return map;
  for (const pkg of readdirSync(packagesDir)) {
    const pkgJson = join(packagesDir, pkg, 'package.json');
    if (!existsSync(pkgJson)) continue;
    const parsed = JSON.parse(readFileSync(pkgJson, 'utf8'));
    const exportsField = parsed.exports ?? {};
    for (const [key, value] of Object.entries(exportsField)) {
      if (key === './package.json') continue;
      const types = typeof value === 'string' ? value : value?.types;
      if (!types) continue;
      const spec = key === '.' ? `@wbfm/${pkg}` : `@wbfm/${pkg}/${key.replace(/^\.\//, '')}`;
      const abs = join(packagesDir, pkg, types.replace(/^\.\//, ''));
      map.set(spec, abs);
    }
  }
  return map;
}

function resolveSpec(spec, importerFile, root, packageMap) {
  if (packageMap.has(spec)) return packageMap.get(spec);
  let base = null;
  if (spec.startsWith('@/')) base = join(root, 'apps', 'web', 'src', spec.slice(2));
  else if (spec.startsWith('.')) base = resolve(dirname(importerFile), spec);
  else return null;
  return resolveFile(base);
}

export function buildGraph(root) {
  const webSrc = join(root, 'apps', 'web', 'src');
  const desktopSrc = join(root, 'apps', 'desktop', 'src');
  const packagesDir = join(root, 'packages');
  const sources = [webSrc, desktopSrc];
  if (existsSync(packagesDir)) {
    for (const pkg of readdirSync(packagesDir)) {
      const src = join(packagesDir, pkg, 'src');
      if (existsSync(src)) sources.push(src);
    }
  }
  const modules = sources.flatMap((dir) => walk(dir));
  const moduleSet = new Set(modules);
  const packageMap = loadPackageExports(root);
  const graph = new Map();
  let edges = 0;
  for (const file of modules) {
    const content = readFileSync(file, 'utf8');
    const deps = new Set();
    for (const match of content.matchAll(/from\s+'([^']+)'/g)) {
      const target = resolveSpec(match[1], file, root, packageMap);
      if (target && moduleSet.has(target) && target !== file) {
        deps.add(target);
        edges += 1;
      }
    }
    graph.set(file, [...deps]);
  }
  return { modules, graph, edges };
}

/** Tarjan SCC */
export function findSccs(graph) {
  let index = 0;
  const indices = new Map();
  const low = new Map();
  const stack = [];
  const onStack = new Set();
  const sccs = [];

  const strongConnect = (node) => {
    indices.set(node, index);
    low.set(node, index);
    index += 1;
    stack.push(node);
    onStack.add(node);
    for (const next of graph.get(node) ?? []) {
      if (!indices.has(next)) {
        strongConnect(next);
        low.set(node, Math.min(low.get(node), low.get(next)));
      } else if (onStack.has(next)) {
        low.set(node, Math.min(low.get(node), indices.get(next)));
      }
    }
    if (low.get(node) === indices.get(node)) {
      const component = [];
      let current;
      do {
        current = stack.pop();
        onStack.delete(current);
        component.push(current);
      } while (current !== node);
      if (component.length >= 2) sccs.push(component);
    }
  };

  for (const node of graph.keys()) {
    if (!indices.has(node)) strongConnect(node);
  }
  return sccs;
}

function loadBaseline(root) {
  const file = join(root, 'scripts', BASELINE_NAME);
  if (!existsSync(file)) return { cycles: [] };
  return JSON.parse(readFileSync(file, 'utf8'));
}

/** 解析 docs/architecture.md §10.6 的循环依赖基线（标题声明数量 + 表格 id/规模）。 */
export function parseCyclesDoc(markdown) {
  const section = markdown.match(/###\s*10\.6\s+循环依赖基线[^\n]*\n([\s\S]*?)(?=\n###\s|\n##\s|$)/);
  if (!section) return null;
  const heading = section[0].split('\n')[0];
  const declared = heading.match(/（\s*(\d+)\s*个\s*SCC\s*）/);
  const rows = [];
  for (const raw of section[1].split(/\r?\n/)) {
    const line = raw.trim();
    if (!line.startsWith('|')) continue;
    const cells = line.replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim());
    if (cells.length < 3 || cells[0] === '#' || /^[-: ]+$/.test(cells[0])) continue;
    const id = cells[0].replace(/`/g, '').trim();
    const size = Number.parseInt(cells[1], 10);
    if (!id || Number.isNaN(size)) continue;
    rows.push({ id, size });
  }
  return { declared: declared ? Number.parseInt(declared[1], 10) : null, rows };
}

/** 对比 §10.6 文档表格与 .cycles-baseline.json：标题数量、id 集合、规模一致。 */
export function diffCyclesDoc(baseline, markdown) {
  const parsed = parseCyclesDoc(markdown);
  if (!parsed) return ['docs/architecture.md 缺少 §10.6 循环依赖基线表格'];
  const cycles = baseline.cycles ?? [];
  const errors = [];
  if (parsed.declared !== cycles.length) {
    errors.push(`§10.6 标题声明 ${parsed.declared ?? '缺失'} 个 SCC，基线为 ${cycles.length} 个`);
  }
  const docById = new Map(parsed.rows.map((row) => [row.id, row.size]));
  const baselineById = new Map(cycles.map((entry) => [entry.id, entry.modules.length]));
  for (const [id, size] of baselineById) {
    if (!docById.has(id)) errors.push(`§10.6 文档缺少基线 SCC：${id}`);
    else if (docById.get(id) !== size) errors.push(`§10.6 文档 ${id} 规模 ${docById.get(id)} ≠ 基线 ${size}`);
  }
  for (const id of docById.keys()) {
    if (!baselineById.has(id)) errors.push(`§10.6 文档登记了不在基线中的 SCC：${id}`);
  }
  return errors;
}

export function runCheck(root) {
  const { modules, graph, edges } = buildGraph(root);
  const sccs = findSccs(graph).map((component) => component.map((file) => toRel(root, file)).sort());
  sccs.sort((a, b) => b.length - a.length);
  const baseline = loadBaseline(root);
  const signatures = new Map(baseline.cycles.map((item) => [item.modules.slice().sort().join('|'), item]));
  const errors = [];
  const legacy = [];
  const matchedSignatures = new Set();
  for (const component of sccs) {
    const signature = component.join('|');
    if (signatures.has(signature)) {
      legacy.push({ component, entry: signatures.get(signature) });
      matchedSignatures.add(signature);
    } else errors.push({ component });
  }
  // 基线陈旧项：登记了但当前已无对应 SCC（已消失/已拆分），提示从基线修剪
  const stale = baseline.cycles.filter((item) => !matchedSignatures.has(item.modules.slice().sort().join('|')));
  return { modules: modules.length, edges, sccs, legacy, errors, stale };
}

function printReport(result) {
  console.log(`模块 ${result.modules}、依赖边 ${result.edges}、SCC ${result.sccs.length}`);
  result.sccs.forEach((component, i) => {
    console.log(`\n#${i + 1}  规模 ${component.length}`);
    for (const file of component) console.log(`  ${file}`);
  });
}

function printLegacy(legacy) {
  if (legacy.length === 0) return;
  console.log(`\n存量循环（已登记，不阻断）：${legacy.length}`);
  for (const { component, entry } of legacy) {
    console.log(`  规模 ${component.length}  ${entry.id}：${entry.reason}`);
  }
}

function printStale(stale) {
  if (stale.length === 0) return;
  console.log(`\n基线陈旧项：${stale.length} 条（当前已无对应 SCC，可修剪）：`);
  for (const item of stale) {
    console.log(`  ${item.id}  规模 ${item.modules.length}：${item.reason}`);
  }
  console.log('请从 scripts/.cycles-baseline.json 删除上述条目，保持基线只降不升。');
}

function printViolations(errors) {
  console.error(`\n发现 ${errors.length} 个未登记循环依赖（M5 门禁）：`);
  for (const { component } of errors) {
    console.error(`  规模 ${component.length}`);
    for (const file of component) console.error(`    ${file}`);
  }
  console.error('\n处理：拆分 barrel 反向导入或把共享类型上移；确属类型环/barrel 环的，登记到 scripts/.cycles-baseline.json。');
}

function selfTest() {
  const temp = mkdtempSync(join(tmpdir(), 'wbfm-cycles-'));
  try {
    const check = (condition, message) => {
      if (!condition) throw new Error(`自测失败：${message}`);
    };
    const src = join(temp, 'apps', 'web', 'src');
    mkdirSync(src, { recursive: true });
    writeFileSync(join(src, 'a.ts'), "import { b } from './b';\nexport const a = b;\n");
    writeFileSync(join(src, 'b.ts'), "import { a } from './a';\nexport const b = a;\n");
    writeFileSync(join(src, 'c.ts'), "import { a } from './a';\nexport const c = a;\n");
    const scripts = join(temp, 'scripts');
    mkdirSync(scripts, { recursive: true });
    writeFileSync(join(scripts, BASELINE_NAME), JSON.stringify({ cycles: [] }));
    const result = runCheck(temp);
    if (result.errors.length !== 1) throw new Error(`自测失败：应检出 1 个循环，实际 ${result.errors.length}`);
    if (result.errors[0].component.length !== 2) {
      throw new Error(`自测失败：循环规模应为 2，实际 ${result.errors[0].component.length}`);
    }
    writeFileSync(
      join(scripts, BASELINE_NAME),
      JSON.stringify({ cycles: [{ id: 'T1', modules: result.errors[0].component, reason: '自测' }] }),
    );
    const second = runCheck(temp);
    if (second.errors.length !== 0 || second.legacy.length !== 1) {
      throw new Error(`自测失败：基线登记后应放行，实际 ${JSON.stringify(second)}`);
    }
    if (second.stale.length !== 0) {
      throw new Error(`自测失败：全部命中时不应有陈旧项，实际 ${JSON.stringify(second.stale)}`);
    }
    // 基线陈旧项：登记的 SCC 已不存在时提示修剪
    const t1 = second.legacy[0].entry;
    writeFileSync(
      join(scripts, BASELINE_NAME),
      JSON.stringify({
        cycles: [
          { id: 'T1', modules: t1.modules, reason: '自测' },
          { id: 'T2', modules: ['apps/web/src/gone-a.ts', 'apps/web/src/gone-b.ts'], reason: '自测：已消失' },
        ],
      }),
    );
    const third = runCheck(temp);
    if (third.errors.length !== 0 || third.legacy.length !== 1 || third.stale.length !== 1) {
      throw new Error(`自测失败：应检出 1 条陈旧基线，实际 ${JSON.stringify(third)}`);
    }
    if (third.stale[0].id !== 'T2') {
      throw new Error(`自测失败：陈旧项应为 T2，实际 ${JSON.stringify(third.stale)}`);
    }
    // v7.70：§10.6 文档循环基线漂移（标题数量 + id 集合 + 规模）
    const docBaseline = {
      cycles: [
        { id: 'C1', modules: ['a.ts', 'b.ts'], reason: '自测' },
        { id: 'C2', modules: ['c.ts', 'd.ts', 'e.ts'], reason: '自测' },
      ],
    };
    const goodDoc = [
      '### 10.6 循环依赖基线（2 个 SCC）',
      '',
      '| # | 规模 | 位置 | 说明 |',
      '|---|---:|---|---|',
      '| C1 | 2 | `a` | x |',
      '| C2 | 3 | `b` | y |',
    ].join('\n');
    check(diffCyclesDoc(docBaseline, goodDoc).length === 0, '同步的 §10.6 表格应通过校验');
    check(
      diffCyclesDoc(docBaseline, goodDoc.replace('2 个 SCC', '3 个 SCC')).some((error) => error.includes('标题声明')),
      '应检出标题数量漂移',
    );
    check(
      diffCyclesDoc(docBaseline, goodDoc.replace('| C2 | 3 |', '| C2 | 4 |')).some((error) => error.includes('规模')),
      '应检出规模漂移',
    );
    check(
      diffCyclesDoc(docBaseline, goodDoc.replace('| C2 | 3 | `b` | y |', '')).some((error) =>
        error.includes('缺少基线 SCC：C2'),
      ),
      '应检出文档缺少 SCC 行',
    );
    check(
      diffCyclesDoc(docBaseline, `${goodDoc}\n| C9 | 2 | \`z\` | z |`).some((error) => error.includes('不在基线')),
      '应检出文档多余 SCC 行',
    );
    console.log('check-cycles 自测通过（检出循环 + 基线登记放行 + 陈旧基线检出 + 文档基线漂移）');
    return true;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

if (process.argv.includes('--self-test')) {
  selfTest();
} else if (process.argv.includes('--report')) {
  printReport(runCheck(ROOT));
} else {
  const result = runCheck(ROOT);
  printLegacy(result.legacy);
  printStale(result.stale);
  const baseline = loadBaseline(ROOT);
  const docPath = join(ROOT, 'docs', DOC_NAME);
  const docSkipped = isPublicMirror(ROOT) && !existsSync(docPath);
  const docErrors = docSkipped
    ? []
    : diffCyclesDoc(baseline, existsSync(docPath) ? readFileSync(docPath, 'utf8') : '');
  if (docErrors.length > 0) {
    console.error('\n循环依赖文档基线漂移（docs/architecture.md §10.6）：');
    for (const error of docErrors) console.error(`  - ${error}`);
    console.error('处理：按 scripts/.cycles-baseline.json 更新 §10.6 的标题数量与表格（规模=模块数）。');
  }
  if (result.errors.length > 0) {
    printViolations(result.errors);
    process.exit(1);
  }
  if (docErrors.length > 0) process.exit(1);
  const docNote = docSkipped
    ? '公开副本无 docs/architecture.md，跳过 §10.6 文档校验。'
    : `文档 §10.6 同步 ${(baseline.cycles ?? []).length} 个 SCC。`;
  console.log(`循环依赖检查通过：SCC ${result.sccs.length} 个，均已在基线登记；${docNote}`);
}
