#!/usr/bin/env node
/**
 * v7.70 ARC-08：运行时环境变量契约门禁。
 *
 * - 扫描 apps/web/src、apps/desktop/src、packages/*\/src 非测试源码的 process.env.WBFM_* 直读；
 * - scripts/.env-contract.json 必须登记全部被读取的 WBFM_* 变量，且每个变量都要在
 *   docs/development.md 与产品源码中出现；
 * - 唯一允许直接读取配置的入口是 canonicalFiles（packages/config 的 readEnv/getEnvFlag）；
 *   其余直读冻结在 legacyReaders（带 reviewBy）：新直读失败、到期失败、清理后未下调基线失败；
 * - packages/config/src/env.ts 的 ENV_FLAGS 开关必须已登记且非 secret。
 *
 * 用法：
 *   node scripts/check-env-contract.mjs [--list]
 *   node scripts/check-env-contract.mjs --update   # 仅用于首次冻结或清理后下调基线
 *   node scripts/check-env-contract.mjs --self-test
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isPublicMirror } from './public-mirror.mjs';
import { confirmManualUpdate } from './manual-update-guard.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONTRACT_REL = 'scripts/.env-contract.json';
const DOCS_REL = 'docs/development.md';
const ENV_FLAGS_FILE = 'packages/config/src/env.ts';
const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  '.next',
  'out',
  'coverage',
  'release',
  '.turbo',
  'test-results',
  'playwright-report',
]);
const SOURCE_RE = /\.(ts|tsx|mjs|cjs|js)$/;
const DIRECT_RE = /process\.env\.(WBFM_[A-Z0-9_]+)|process\.env\[\s*['"](WBFM_[A-Z0-9_]+)['"]\s*\]/g;
const ANY_WBFM_RE = /\bWBFM_[A-Z0-9_]+\b/g;

function isTestFile(file) {
  return /__tests__|\.test\.|\.spec\.|__mocks__|\.d\.ts$/.test(file);
}

function scanRoots(root) {
  const roots = ['apps/web/src', 'apps/desktop/src'];
  const packagesDir = path.join(root, 'packages');
  if (fs.existsSync(packagesDir)) {
    for (const entry of fs.readdirSync(packagesDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const src = `packages/${entry.name}/src`;
      if (fs.existsSync(path.join(root, src))) roots.push(src);
    }
  }
  return roots;
}

function walk(dir, acc = []) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return acc;
  }
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, acc);
    else if (SOURCE_RE.test(entry.name)) acc.push(full);
  }
  return acc;
}

/** 扫描实际直读：file -> Map<var, line[]>；同时返回源码中出现过的全部 WBFM_* 字面量 */
export function scanEnvAccess(root) {
  const actual = new Map();
  const referenced = new Set();
  let files = 0;
  for (const relRoot of scanRoots(root)) {
    for (const full of walk(path.join(root, relRoot))) {
      const rel = path.relative(root, full).split(path.sep).join('/');
      if (isTestFile(rel)) continue;
      const text = fs.readFileSync(full, 'utf8');
      files += 1;
      for (const match of text.matchAll(ANY_WBFM_RE)) referenced.add(match[0]);
      DIRECT_RE.lastIndex = 0;
      let match;
      while ((match = DIRECT_RE.exec(text))) {
        const name = match[1] ?? match[2];
        const line = text.slice(0, match.index).split('\n').length;
        if (!actual.has(rel)) actual.set(rel, new Map());
        const vars = actual.get(rel);
        if (!vars.has(name)) vars.set(name, []);
        vars.get(name).push(line);
      }
    }
  }
  return { actual, referenced, files };
}

function versionTuple(value) {
  return String(value)
    .replace(/^v/, '')
    .split(/[.-]/)
    .slice(0, 3)
    .map((part) => Number.parseInt(part, 10) || 0);
}

export function versionAtLeast(current, required) {
  const a = versionTuple(current);
  const b = versionTuple(required);
  for (let i = 0; i < 3; i += 1) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  return true;
}

/** 纯分类：canonical 放行；其余直读必须是已登记变量 + legacyReaders 冻结项。 */
export function classifyEnvAccess({ actual, variables, legacyEntries, canonicalFiles, version }) {
  const unregisteredVars = [];
  const newDirect = [];
  const staleLegacy = [];
  const expired = [];
  const secretDirect = [];
  const legacyByFile = new Map(legacyEntries.map((entry) => [entry.file, entry]));
  for (const [file, vars] of actual) {
    const canonical = canonicalFiles.has(file);
    const entry = legacyByFile.get(file);
    for (const [name, lines] of vars) {
      if (!variables[name]) unregisteredVars.push({ name, file, line: lines[0] });
      if (canonical) continue;
      if (variables[name]?.secret) secretDirect.push({ name, file });
      if (!entry || !(entry.vars ?? []).includes(name)) {
        newDirect.push({ name, file, line: lines[0] });
      }
    }
  }
  for (const entry of legacyEntries) {
    const actualVars = actual.get(entry.file) ?? new Map();
    let stillRead = false;
    for (const name of entry.vars ?? []) {
      if (actualVars.has(name)) stillRead = true;
      else staleLegacy.push({ file: entry.file, name });
    }
    if (stillRead && entry.reviewBy && versionAtLeast(version, entry.reviewBy)) {
      expired.push({ file: entry.file, reviewBy: entry.reviewBy });
    }
  }
  return { unregisteredVars, newDirect, staleLegacy, expired, secretDirect };
}

function selfTest() {
  const variables = {
    WBFM_A: { secret: false },
    WBFM_B: { secret: false },
    WBFM_SECRET: { secret: true },
  };
  const canonicalFiles = new Set(['packages/config/src/env.ts']);
  const legacyEntries = [
    { file: 'apps/desktop/src/a.ts', vars: ['WBFM_A'], reviewBy: '7.72' },
    { file: 'apps/desktop/src/old.ts', vars: ['WBFM_B'], reviewBy: '7.71' },
  ];
  const actual = new Map([
    ['packages/config/src/env.ts', new Map([['WBFM_B', [1]]])],
    ['apps/desktop/src/a.ts', new Map([['WBFM_A', [3]], ['WBFM_NEW', [4]]])],
    ['apps/web/src/b.ts', new Map([['WBFM_SECRET', [9]]])],
  ]);
  const check = (condition, message) => {
    if (!condition) throw new Error(`env-contract 自测失败：${message}`);
  };
  const result = classifyEnvAccess({
    actual,
    variables,
    legacyEntries,
    canonicalFiles,
    version: '7.70.0',
  });
  check(result.unregisteredVars.some((v) => v.name === 'WBFM_NEW'), '未登记变量应失败');
  check(
    result.newDirect.some((v) => v.name === 'WBFM_NEW') &&
      result.newDirect.some((v) => v.name === 'WBFM_SECRET') &&
      result.newDirect.length === 2,
    '新增直读应失败，且只报非 canonical 的直读',
  );
  check(
    result.newDirect.every((v) => v.file !== 'packages/config/src/env.ts'),
    'canonical 入口读取不应失败',
  );
  check(
    result.staleLegacy.some((v) => v.file === 'apps/desktop/src/old.ts'),
    '已消失的 legacy 直读应报陈旧',
  );
  check(result.expired.length === 0, '未到期基线不应报错');
  check(result.secretDirect.some((v) => v.name === 'WBFM_SECRET'), 'secret 直读应计入');
  const late = classifyEnvAccess({
    actual,
    variables,
    legacyEntries,
    canonicalFiles,
    version: '7.72.0',
  });
  check(late.expired.some((v) => v.file === 'apps/desktop/src/a.ts'), '到期基线应报错');
  console.log('env-contract 自测通过（canonical/新直读/未登记变量/陈旧基线/到期/secret）');
}

function assertContract(contract) {
  if (!contract || typeof contract !== 'object') throw new Error('环境变量契约不是对象');
  if (!contract.variables || typeof contract.variables !== 'object') throw new Error('缺少 variables');
  if (!contract.canonicalFiles || typeof contract.canonicalFiles !== 'object') {
    throw new Error('缺少 canonicalFiles');
  }
  if (!Array.isArray(contract.legacyReaders)) throw new Error('缺少 legacyReaders');
}

function main() {
  const rootFlag = process.argv.indexOf('--root');
  const root = rootFlag >= 0 && process.argv[rootFlag + 1] ? path.resolve(process.argv[rootFlag + 1]) : ROOT;
  const contractPath = path.join(root, CONTRACT_REL);
  if (!fs.existsSync(contractPath)) {
    console.error(`缺少 ${CONTRACT_REL}；先建立环境变量契约`);
    process.exit(2);
  }
  const contract = JSON.parse(fs.readFileSync(contractPath, 'utf8'));
  assertContract(contract);
  const canonical = new Set(Object.keys(contract.canonicalFiles));
  const { actual, referenced, files } = scanEnvAccess(root);

  if (process.argv.includes('--update')) {
    confirmManualUpdate({ script: 'scripts/check-env-contract.mjs', targets: [contractPath] });
    const existing = new Map(contract.legacyReaders.map((entry) => [entry.file, entry]));
    const legacyReaders = [...actual.entries()]
      .filter(([file]) => !canonical.has(file))
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([file, vars]) => {
        const entry = existing.get(file);
        return {
          file,
          vars: [...vars.keys()].sort(),
          reviewBy: entry?.reviewBy ?? '7.72',
          reason: entry?.reason ?? '历史直读，冻结待迁移至 @wbfm/config；只减不增',
        };
      });
    fs.writeFileSync(
      contractPath,
      `${JSON.stringify({ ...contract, legacyReaders }, null, 2)}\n`,
      'utf8',
    );
    const pairs = legacyReaders.reduce((sum, entry) => sum + entry.vars.length, 0);
    console.log(`已更新环境变量直读基线：${legacyReaders.length} 个文件 / ${pairs} 对`);
    return;
  }

  const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  const result = classifyEnvAccess({
    actual,
    variables: contract.variables,
    legacyEntries: contract.legacyReaders,
    canonicalFiles: canonical,
    version,
  });

  // 登记表/文档/ENV_FLAGS 漂移检查
  const docsText = fs.existsSync(path.join(root, DOCS_REL))
    ? fs.readFileSync(path.join(root, DOCS_REL), 'utf8')
    : '';
  // 公开副本不含 docs/development.md：只跳过文档表漂移校验，源码侧登记/直读/ENV_FLAGS 照常阻断。
  const publicMirror = isPublicMirror(root);
  if (publicMirror) console.log('env-contract: 公开副本无 docs/development.md，跳过文档环境变量表校验');
  const mentions = (text, name) => new RegExp(`(^|[^A-Z0-9_])${name}([^A-Z0-9_]|$)`).test(text);
  const staleVariables = Object.keys(contract.variables).filter((name) => !referenced.has(name));
  const undocumentedVariables = publicMirror
    ? []
    : Object.keys(contract.variables).filter((name) => !mentions(docsText, name));
  const envSource = fs.existsSync(path.join(root, ENV_FLAGS_FILE))
    ? fs.readFileSync(path.join(root, ENV_FLAGS_FILE), 'utf8')
    : '';
  const flagsBlock = envSource.match(/export const ENV_FLAGS = \{([\s\S]*?)\} as const;/);
  const rawFlags = flagsBlock
    ? [...flagsBlock[1].matchAll(/:\s*'([A-Z0-9_]+)'/g)].map((match) => match[1])
    : [];
  const flagViolations = flagsBlock
    ? rawFlags.filter((name) => !contract.variables[name] || contract.variables[name].secret)
    : ['ENV_FLAGS 块缺失'];

  if (process.argv.includes('--list')) {
    for (const [file, vars] of [...actual.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      for (const [name, lines] of vars) {
        const status = canonical.has(file)
          ? 'canonical'
          : contract.legacyReaders.some((entry) => entry.file === file && entry.vars?.includes(name))
            ? 'legacy'
            : 'UNREGISTERED';
        console.log(`${status}  ${file}:${lines[0]}  ${name}`);
      }
    }
  }

  let failed = false;
  const fail = (title, lines, hint) => {
    failed = true;
    console.error(`\n${title}`);
    for (const line of lines) console.error(`  ${line}`);
    if (hint) console.error(`处理：${hint}`);
  };

  if (result.unregisteredVars.length > 0) {
    fail(
      'env-contract 门禁失败：读取了未登记的 WBFM_* 变量（ARC-08）',
      result.unregisteredVars.map((item) => `${item.file}:${item.line}  ${item.name}`),
      '在 scripts/.env-contract.json 的 variables 登记作用域/类型/是否密钥/说明，并同步 docs/development.md 环境变量表。',
    );
  }
  if (result.newDirect.length > 0) {
    fail(
      'env-contract 门禁失败：出现未冻结的 process.env 直读（ARC-08）',
      result.newDirect.map((item) => `${item.file}:${item.line}  ${item.name}`),
      '改用 @wbfm/config 的 readEnv()/getEnvFlag()/isEnvFlagOn()；确需历史直读须在 legacyReaders 登记并评审（新代码不接受直读）。',
    );
  }
  if (result.staleLegacy.length > 0) {
    fail(
      'env-contract 门禁失败：legacyReaders 存在已清理的直读（基线只减不增）',
      result.staleLegacy.map((item) => `${item.file}  ${item.name}`),
      '运行 node scripts/check-env-contract.mjs --update 下调基线。',
    );
  }
  if (result.expired.length > 0) {
    fail(
      'env-contract 门禁失败：legacyReaders 已到 reviewBy，需迁移或重新评审',
      result.expired.map((item) => `${item.file}  reviewBy=${item.reviewBy}`),
      '迁移到 @wbfm/config 读取并 --update 下调基线；确需续期须说明理由并更新 reviewBy。',
    );
  }
  if (staleVariables.length > 0) {
    fail(
      'env-contract 门禁失败：variables 存在源码中已不再出现的变量（登记陈旧）',
      staleVariables,
      '从 scripts/.env-contract.json 与 docs/development.md 删除，或在源码中恢复使用。',
    );
  }
  if (undocumentedVariables.length > 0) {
    fail(
      'env-contract 门禁失败：已登记的运行时变量未写入 docs/development.md 环境变量表',
      undocumentedVariables,
      '在 docs/development.md 的环境变量参考中补充该变量。',
    );
  }
  if (flagViolations.length > 0) {
    fail(
      'env-contract 门禁失败：ENV_FLAGS 与契约登记不一致',
      flagViolations,
      'ENV_FLAGS 的每个非密钥开关都必须在 variables 中登记且 secret=false。',
    );
  }
  if (failed) process.exit(1);

  const legacyFiles = contract.legacyReaders.length;
  const legacyPairs = contract.legacyReaders.reduce((sum, entry) => sum + (entry.vars?.length ?? 0), 0);
  console.log(
    `env-contract check: PASS（扫描 ${files} 个源码文件；登记 WBFM_* 变量 ${Object.keys(contract.variables).length} 个；` +
      `直读冻结 ${legacyFiles} 文件/${legacyPairs} 处；secret 直读 ${result.secretDirect.length} 处；` +
      `ENV_FLAGS ${rawFlags.length} 项；新增未登记 0）`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--self-test')) selfTest();
  else main();
}
