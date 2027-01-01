#!/usr/bin/env node
/**
 * v7.70 ENG-05：ESLint warning 预算门禁（只减不增）。
 *
 * 规则：
 * - 每个 workspace 包（apps/*、packages/*，含 lint 脚本）必须带 `--max-warnings <预算>`，
 *   且取值必须与 scripts/.eslint-warning-budget.json 登记一致；
 * - 预算值为非负整数（禁止 -1 无限警告）；缺预算登记、过期预算条目、脚本缺省/漂移均失败；
 * - 收紧 warning 后同步下调预算；提高预算须评审说明并改本文件。
 *
 * 用法：
 *   node scripts/check-eslint-budget.mjs
 *   node scripts/check-eslint-budget.mjs --list
 *   node scripts/check-eslint-budget.mjs --self-test
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BUDGET_REL = 'scripts/.eslint-warning-budget.json';
const MAX_WARNINGS_RE = /--max-warnings(?:=|\s+)(-?\d+)/g;

/** 收集 workspace 包的 lint 脚本（仅 apps/* 与 packages/* 直接子目录，跳过生成产物）。 */
export function collectWorkspaceLintPackages(root) {
  const packages = [];
  for (const scope of ['apps', 'packages']) {
    const dir = path.join(root, scope);
    if (!fs.existsSync(dir)) continue;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name === 'node_modules' || entry.name === 'dist') continue;
      const pkgPath = path.join(dir, entry.name, 'package.json');
      if (!fs.existsSync(pkgPath)) continue;
      let pkg;
      try {
        pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      } catch {
        continue;
      }
      const lint = pkg.scripts?.lint;
      if (typeof lint !== 'string' || lint.trim() === '') continue;
      packages.push({ name: pkg.name ?? `${scope}/${entry.name}`, lint });
    }
  }
  return packages.sort((a, b) => a.name.localeCompare(b.name));
}

/** 纯校验：返回错误列表。packages 为 { name, lint }[]，budget 为预算文件 JSON。 */
export function findEslintBudgetErrors({ budget, packages }) {
  const errors = [];
  const entries = budget?.packages;
  if (!entries || typeof entries !== 'object' || Array.isArray(entries)) {
    return ['预算文件缺少 packages 映射'];
  }
  const packageNames = new Set(packages.map((pkg) => pkg.name));
  for (const [name, value] of Object.entries(entries)) {
    if (!Number.isInteger(value) || value < 0) {
      errors.push(`预算值必须是非负整数：${name} = ${JSON.stringify(value)}`);
    }
  }
  for (const { name, lint } of packages) {
    if (!(name in entries)) {
      errors.push(`workspace 包缺少预算登记：${name}（lint: ${lint}）`);
      continue;
    }
    const matches = [...lint.matchAll(MAX_WARNINGS_RE)].map((match) => Number.parseInt(match[1], 10));
    if (matches.length === 0) {
      errors.push(`${name} 的 lint 脚本缺少 --max-warnings：${lint}`);
      continue;
    }
    if (matches.length > 1) {
      errors.push(`${name} 的 lint 脚本出现多个 --max-warnings：${lint}`);
      continue;
    }
    const actual = matches[0];
    if (actual < 0) {
      errors.push(`${name} 的 --max-warnings 不得为负数（禁止无限警告）：${actual}`);
      continue;
    }
    if (Number.isInteger(entries[name]) && entries[name] >= 0 && actual !== entries[name]) {
      errors.push(
        `${name} 的 lint --max-warnings ${actual} 与预算 ${entries[name]} 不一致` +
          '（只减不增；提高预算须评审并同步 scripts/.eslint-warning-budget.json）',
      );
    }
  }
  for (const name of Object.keys(entries)) {
    if (!packageNames.has(name)) errors.push(`预算登记了不存在或无 lint 脚本的包：${name}`);
  }
  return errors;
}

function selfTest() {
  const check = (condition, message) => {
    if (!condition) throw new Error(`eslint-budget 自测失败：${message}`);
  };
  const basePackages = [
    { name: '@wbfm/web', lint: 'next lint --max-warnings 68' },
    { name: '@wbfm/core', lint: 'eslint src --ext .ts --max-warnings 0' },
  ];
  const baseBudget = { packages: { '@wbfm/web': 68, '@wbfm/core': 0 } };
  check(findEslintBudgetErrors({ budget: baseBudget, packages: basePackages }).length === 0, '匹配预算应通过');
  check(
    findEslintBudgetErrors({
      budget: baseBudget,
      packages: [{ name: '@wbfm/web', lint: 'next lint' }, basePackages[1]],
    }).some((e) => e.includes('缺少 --max-warnings')),
    '应检出 lint 脚本缺少 --max-warnings',
  );
  check(
    findEslintBudgetErrors({
      budget: baseBudget,
      packages: [{ name: '@wbfm/web', lint: 'next lint --max-warnings 70' }, basePackages[1]],
    }).some((e) => e.includes('不一致')),
    '应检出脚本预算高于登记预算',
  );
  check(
    findEslintBudgetErrors({
      budget: baseBudget,
      packages: [{ name: '@wbfm/web', lint: 'next lint --max-warnings -1' }, basePackages[1]],
    }).some((e) => e.includes('不得为负数')),
    '应检出无限警告（-1）',
  );
  check(
    findEslintBudgetErrors({
      budget: baseBudget,
      packages: [...basePackages, { name: '@wbfm/new', lint: 'eslint src --ext .ts --max-warnings 0' }],
    }).some((e) => e.includes('缺少预算登记')),
    '应检出未登记预算的新包',
  );
  check(
    findEslintBudgetErrors({
      budget: { packages: { ...baseBudget.packages, '@wbfm/gone': 0 } },
      packages: basePackages,
    }).some((e) => e.includes('不存在或无 lint 脚本')),
    '应检出过期预算条目',
  );
  check(
    findEslintBudgetErrors({
      budget: { packages: { ...baseBudget.packages, '@wbfm/web': -2 } },
      packages: basePackages,
    }).some((e) => e.includes('非负整数')),
    '应检出非法预算值',
  );
  check(
    findEslintBudgetErrors({
      budget: baseBudget,
      packages: [{ name: '@wbfm/web', lint: 'next lint --max-warnings 68 --max-warnings 68' }, basePackages[1]],
    }).some((e) => e.includes('多个 --max-warnings')),
    '应检出重复 --max-warnings',
  );
  console.log('eslint-budget 自测通过（缺省/漂移/负数/新包/过期预算/非法值/重复参数）');
}

function main() {
  if (process.argv.includes('--self-test')) {
    selfTest();
    return;
  }
  const budgetPath = path.join(ROOT, BUDGET_REL);
  if (!fs.existsSync(budgetPath)) {
    console.error(`缺少 ${BUDGET_REL}；先登记各包 ESLint warning 预算`);
    process.exit(2);
  }
  const budget = JSON.parse(fs.readFileSync(budgetPath, 'utf8'));
  const packages = collectWorkspaceLintPackages(ROOT);
  if (process.argv.includes('--list')) {
    for (const { name, lint } of packages) {
      const value = Object.prototype.hasOwnProperty.call(budget.packages ?? {}, name) ? budget.packages[name] : 'UNREGISTERED';
      console.log(`${name} :: budget=${value} :: ${lint}`);
    }
  }
  const errors = findEslintBudgetErrors({ budget, packages });
  if (errors.length > 0) {
    console.error('eslint-budget 门禁失败（ENG-05）：ESLint warning 预算与 lint 脚本不一致');
    for (const error of errors) console.error(`  - ${error}`);
    console.error('处理：收紧 warning 后同步下调 scripts/.eslint-warning-budget.json 与包 lint 脚本；提高预算须评审说明。');
    process.exit(1);
  }
  const total = Object.values(budget.packages).reduce((sum, value) => sum + value, 0);
  const nonZero = Object.entries(budget.packages)
    .filter(([, value]) => value > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([name, value]) => `${name.replace('@wbfm/', '')} ${value}`)
    .join(' / ');
  console.log(
    `eslint-budget check: PASS（${packages.length} 个 workspace 包 lint 均带 --max-warnings；` +
      `预算合计 ${total}：${nonZero}；其余包 0）`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
