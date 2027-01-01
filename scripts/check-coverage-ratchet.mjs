#!/usr/bin/env node
/**
 * v7.70 ENG-04：覆盖率阈值 ratchet 门禁（存量基线只升不降）。
 *
 * 背景：desktop/shared 此前 test:unit 不带 --coverage、无阈值；motion 带 --coverage 但无阈值；
 * web 仅对 lib/server、features/chat、features/voice 三个目录卡 60%，API 路由与其余包不在阈值内。
 * vitest 的 thresholds 只在 test:unit 带 --coverage 时生效，且可被随手下调——本门禁把阈值登记为基线，
 * 配置中实际阈值必须 >= 基线，新增阈值必须登记，防止覆盖率门槛被静默降低或形同虚设。
 *
 * 规则：
 * - scripts/.coverage-baseline.json 登记每个包的 vitest 配置、package.json 与阈值基线（全局维度或 glob）；
 * - 对应 vitest 配置的 thresholds 必须 >= 基线；缺阈值、低于基线均失败；
 * - 配置中新增的全局/glob 阈值必须同步登记基线（未登记失败，避免新增阈值未入基线）；
 * - 登记了基线的包，package.json 的 test:unit 必须带 --coverage（否则阈值不会执行）；
 * - 基线登记但配置/包不存在的陈旧条目失败；不支持 --update 自动改基线（提高阈值须评审并同步改两处）。
 *
 * 用法：
 *   node scripts/check-coverage-ratchet.mjs
 *   node scripts/check-coverage-ratchet.mjs --list
 *   node scripts/check-coverage-ratchet.mjs --self-test
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASELINE_REL = 'scripts/.coverage-baseline.json';
const METRICS = new Set(['statements', 'lines', 'functions', 'branches']);

/** 从源码文本提取 `thresholds: { ... }` 的块内容（按花括号配平，不含外层花括号）；找不到返回 null。 */
export function extractThresholdsBlock(text) {
  const match = /thresholds\s*:\s*\{/.exec(text);
  if (!match) return null;
  const start = match.index + match[0].length;
  let depth = 1;
  let i = start;
  while (i < text.length && depth > 0) {
    const ch = text[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') depth -= 1;
    i += 1;
  }
  if (depth !== 0) return null;
  return text.slice(start, i - 1);
}

/** 字符串感知地剥离注释：glob 键以 `/**` 结尾，不能用正则直接删块注释（会误吞后续 glob）。 */
function stripComments(block) {
  let out = '';
  let i = 0;
  let quote = null;
  while (i < block.length) {
    const ch = block[i];
    if (quote) {
      out += ch;
      if (ch === '\\') {
        out += block[i + 1] ?? '';
        i += 2;
        continue;
      }
      if (ch === quote) quote = null;
      i += 1;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === '/' && block[i + 1] === '/') {
      while (i < block.length && block[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && block[i + 1] === '*') {
      i += 2;
      while (i < block.length && !(block[i] === '*' && block[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

/**
 * 解析 vitest 配置文本中的 thresholds：返回 { global, globs }；无法解析返回 null。
 * - 全局维度：`statements: 80` 等 → global.statements
 * - glob 维度：`'**\/src/app/api/**': { statements: 50, lines: 50 }` → globs['**\/src/app/api/**']
 */
export function parseThresholds(configText) {
  const block = extractThresholdsBlock(configText);
  if (block === null) return null;
  const text = stripComments(block);
  const global = {};
  const globs = {};
  let i = 0;
  while (i < text.length) {
    while (i < text.length && /[\s,]/.test(text[i])) i += 1;
    if (i >= text.length) break;
    let key;
    const quote = text[i];
    if (quote === "'" || quote === '"' || quote === '`') {
      const end = text.indexOf(quote, i + 1);
      if (end < 0) return null;
      key = text.slice(i + 1, end);
      i = end + 1;
    } else {
      const match = /^[A-Za-z_$][\w$]*/.exec(text.slice(i));
      if (!match) return null;
      key = match[0];
      i += key.length;
    }
    while (i < text.length && /\s/.test(text[i])) i += 1;
    if (text[i] !== ':') return null;
    i += 1;
    while (i < text.length && /\s/.test(text[i])) i += 1;
    if (text[i] === '{') {
      const start = i + 1;
      let depth = 1;
      i += 1;
      while (i < text.length && depth > 0) {
        if (text[i] === '{') depth += 1;
        else if (text[i] === '}') depth -= 1;
        i += 1;
      }
      if (depth !== 0) return null;
      const entry = {};
      for (const metricMatch of text
        .slice(start, i - 1)
        .matchAll(/([A-Za-z_$][\w$]*)\s*:\s*(-?\d+(?:\.\d+)?)/g)) {
        entry[metricMatch[1]] = Number(metricMatch[2]);
      }
      globs[key] = entry;
    } else {
      const valueMatch = /^(-?\d+(?:\.\d+)?)/.exec(text.slice(i));
      if (valueMatch) {
        global[key] = Number(valueMatch[1]);
        i += valueMatch[0].length;
      } else {
        // 非数值项（如 perFile: true）：跳过到下一个逗号
        const comma = text.indexOf(',', i);
        i = comma < 0 ? text.length : comma + 1;
      }
    }
  }
  return { global, globs };
}

/**
 * 纯校验：返回错误列表。readFile(relPath) 返回文本或 null（不存在）。
 * baseline 为 scripts/.coverage-baseline.json 的 JSON。
 */
export function findCoverageRatchetErrors({ baseline, readFile }) {
  const errors = [];
  const packages = baseline?.packages;
  if (!packages || typeof packages !== 'object' || Array.isArray(packages) || Object.keys(packages).length === 0) {
    return ['基线文件缺少 packages 映射'];
  }
  for (const [name, entry] of Object.entries(packages)) {
    if (!entry || typeof entry.config !== 'string' || typeof entry.packageJson !== 'string') {
      errors.push(`基线条目缺少 config/packageJson：${name}`);
      continue;
    }
    const configText = readFile(entry.config);
    if (configText === null) {
      errors.push(`基线登记的 vitest 配置不存在：${name}（${entry.config}）`);
      continue;
    }
    const thresholds = parseThresholds(configText);
    if (!thresholds) {
      errors.push(`${name} 的 vitest 配置缺少可解析的 thresholds 块：${entry.config}`);
      continue;
    }
    const pkgText = readFile(entry.packageJson);
    if (pkgText === null) {
      errors.push(`基线登记的 package.json 不存在：${name}（${entry.packageJson}）`);
      continue;
    }
    let pkg;
    try {
      pkg = JSON.parse(pkgText);
    } catch {
      errors.push(`${name} 的 package.json 无法解析：${entry.packageJson}`);
      continue;
    }
    const testUnit = pkg?.scripts?.['test:unit'];
    if (typeof testUnit !== 'string' || !/--coverage\b/.test(testUnit)) {
      errors.push(`${name} 的 test:unit 未带 --coverage（阈值不会执行）：${JSON.stringify(testUnit)}`);
    }
    const expected = entry.thresholds;
    if (!expected || typeof expected !== 'object' || Array.isArray(expected) || Object.keys(expected).length === 0) {
      errors.push(`基线条目缺少 thresholds：${name}`);
      continue;
    }
    for (const [key, value] of Object.entries(expected)) {
      if (METRICS.has(key)) {
        const actual = thresholds.global[key];
        if (typeof actual !== 'number') {
          errors.push(`${name} 配置缺少阈值 ${key}（基线 ${value}）`);
        } else if (actual < value) {
          errors.push(`${name} 的 ${key} 阈值 ${actual} 低于基线 ${value}（覆盖率基线只升不降）`);
        }
      } else {
        const entryThresholds = thresholds.globs[key];
        if (!entryThresholds) {
          errors.push(`${name} 配置缺少 glob 阈值 ${key}（基线 ${JSON.stringify(value)}）`);
          continue;
        }
        for (const [metric, min] of Object.entries(value)) {
          const actual = entryThresholds[metric];
          if (typeof actual !== 'number') {
            errors.push(`${name} 的 ${key} 缺少阈值 ${metric}（基线 ${min}）`);
          } else if (actual < min) {
            errors.push(`${name} 的 ${key} ${metric} 阈值 ${actual} 低于基线 ${min}（覆盖率基线只升不降）`);
          }
        }
      }
    }
    for (const [key, value] of Object.entries(thresholds.global)) {
      if (METRICS.has(key) && !(key in expected)) {
        errors.push(`${name} 配置的全局阈值 ${key}=${value} 未登记基线`);
      }
    }
    for (const [key, value] of Object.entries(thresholds.globs)) {
      if (!(key in expected)) {
        errors.push(`${name} 配置的 glob 阈值 ${key} 未登记基线`);
        continue;
      }
      for (const metric of Object.keys(value)) {
        if (METRICS.has(metric) && !(metric in expected[key])) {
          errors.push(`${name} 的 ${key} 配置了未登记基线的阈值 ${metric}=${value[metric]}`);
        }
      }
    }
  }
  return errors;
}

function selfTest() {
  const check = (condition, message) => {
    if (!condition) throw new Error(`coverage-ratchet 自测失败：${message}`);
  };
  const config = (thresholds) => `export default { test: { coverage: { thresholds: ${thresholds} } } };`;
  const pkg = (script) => JSON.stringify({ scripts: { 'test:unit': script } });
  const base = {
    version: 1,
    packages: {
      '@wbfm/demo': {
        config: 'apps/demo/vitest.config.ts',
        packageJson: 'apps/demo/package.json',
        thresholds: { statements: 80, lines: 80 },
      },
      '@wbfm/web': {
        config: 'apps/web/vitest.config.ts',
        packageJson: 'apps/web/package.json',
        thresholds: { '**/src/app/api/**': { statements: 50, lines: 50 } },
      },
    },
  };
  const files = {
    'apps/demo/vitest.config.ts': config('{ statements: 82, lines: 82 }'),
    'apps/demo/package.json': pkg('vitest run --coverage'),
    'apps/web/vitest.config.ts': config("{ '**/src/app/api/**': { statements: 55, lines: 55 } }"),
    'apps/web/package.json': pkg('vitest run --coverage'),
  };
  const read = (p) => (p in files ? files[p] : null);
  const errorsWith = (overrides) =>
    findCoverageRatchetErrors({
      baseline: base,
      readFile: (p) => (p in overrides ? overrides[p] : read(p)),
    });
  check(findCoverageRatchetErrors({ baseline: base, readFile: read }).length === 0, '匹配基线与配置应通过');
  check(
    errorsWith({ 'apps/demo/vitest.config.ts': config('{ statements: 75, lines: 82 }') }).some((e) =>
      e.includes('低于基线'),
    ),
    '应检出全局阈值下调',
  );
  check(
    errorsWith({
      'apps/web/vitest.config.ts': config("{ '**/src/app/api/**': { statements: 45, lines: 55 } }"),
    }).some((e) => e.includes('低于基线')),
    '应检出 glob 阈值下调',
  );
  check(
    errorsWith({ 'apps/demo/vitest.config.ts': config('{ statements: 82 }') }).some((e) => e.includes('缺少阈值')),
    '应检出配置缺少阈值',
  );
  check(
    errorsWith({ 'apps/demo/vitest.config.ts': config('{ statements: 82, lines: 82, branches: 70 }') }).some((e) =>
      e.includes('未登记基线'),
    ),
    '应检出未登记基线的全局阈值',
  );
  check(
    errorsWith({
      'apps/web/vitest.config.ts': config(
        "{ '**/src/app/api/**': { statements: 55, lines: 55 }, '**/src/lib/**': { statements: 60 } }",
      ),
    }).some((e) => e.includes('未登记基线')),
    '应检出未登记基线的 glob 阈值',
  );
  check(
    errorsWith({ 'apps/demo/package.json': pkg('vitest run') }).some((e) => e.includes('未带 --coverage')),
    '应检出 test:unit 缺少 --coverage',
  );
  check(
    errorsWith({ 'apps/demo/vitest.config.ts': null }).some((e) => e.includes('配置不存在')),
    '应检出陈旧基线（配置不存在）',
  );
  check(
    errorsWith({ 'apps/demo/vitest.config.ts': 'export default {};' }).some((e) => e.includes('缺少可解析的 thresholds')),
    '应检出缺少 thresholds 块',
  );
  check(parseThresholds(config("{ '**/src/lib/server/**': { statements: 60, lines: 60 } }"))?.globs['**/src/lib/server/**']?.statements === 60, '应能解析 glob 阈值');
  const multiGlob = parseThresholds(
    config(
      "{ '**/src/lib/server/**': { statements: 60, lines: 60 }, // 关键域\n" +
        "    '**/src/app/api/**': { statements: 55, lines: 55, branches: 65 } }",
    ),
  );
  check(
    multiGlob?.globs['**/src/lib/server/**']?.statements === 60 &&
      multiGlob?.globs['**/src/app/api/**']?.branches === 65 &&
      Object.keys(multiGlob?.globs ?? {}).length === 2,
    '应能解析多个 glob 阈值（/** 结尾键不被注释剥离误吞）',
  );
  console.log('coverage-ratchet 自测通过（全局/glob 下调、缺失、未登记、缺 --coverage、陈旧配置、无 thresholds）');
}

function main() {
  if (process.argv.includes('--self-test')) {
    selfTest();
    return;
  }
  const baselinePath = path.join(ROOT, BASELINE_REL);
  if (!fs.existsSync(baselinePath)) {
    console.error(`缺少 ${BASELINE_REL}；先用 scripts/.coverage-baseline.json 登记各包覆盖率阈值基线`);
    process.exit(2);
  }
  const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
  const readFile = (rel) => {
    const full = path.join(ROOT, rel);
    return fs.existsSync(full) ? fs.readFileSync(full, 'utf8') : null;
  };
  if (process.argv.includes('--list')) {
    for (const [name, entry] of Object.entries(baseline.packages ?? {})) {
      console.log(`${name} :: ${entry.config} :: ${JSON.stringify(entry.thresholds)}`);
    }
  }
  const errors = findCoverageRatchetErrors({ baseline, readFile });
  if (errors.length > 0) {
    console.error('coverage-ratchet 门禁失败（ENG-04）：覆盖率阈值低于基线或与基线不一致');
    for (const error of errors) console.error(`  - ${error}`);
    console.error(
      '处理：将 vitest 配置的 thresholds 调回 >= 基线；提高阈值时同步上调 scripts/.coverage-baseline.json；' +
        '禁止下调覆盖率基线（确需重评须评审说明）。',
    );
    process.exit(1);
  }
  const names = Object.keys(baseline.packages ?? {});
  const scopes = names.reduce((sum, name) => {
    const thresholds = baseline.packages[name].thresholds ?? {};
    return sum + Object.keys(thresholds).length;
  }, 0);
  console.log(
    `coverage-ratchet check: PASS（${names.length} 个包 / ${scopes} 个阈值范围；阈值均 >= 基线，test:unit 均带 --coverage；` +
      `基线见 ${BASELINE_REL}，只升不降）`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
