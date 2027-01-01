#!/usr/bin/env node
/**
 * v7.70 ARC-06：Web 首屏路由包体预算门禁（构建后）。
 *
 * 依据 apps/web/.next/app-build-manifest.json 汇总每个受控路由的初始 chunk
 * （JS/CSS，未压缩）总字节，与 scripts/.web-bundle-budget.json 的预算比较；超预算失败。
 * 预算口径与路由清单集中在预算文件；调高预算须评审并写明理由（只降不增为原则）。
 *
 * 产物缺失时 SKIP exit 0（供无构建产物的 check job）；apps/web/scripts/build.mjs
 * 在构建成功后强制执行。
 *
 * 用法：
 *   node scripts/check-web-bundle-budget.mjs [--json] [--root <dir>]
 *   node scripts/check-web-bundle-budget.mjs --self-test
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BUDGET_REL = 'scripts/.web-bundle-budget.json';

function distDirName() {
  return process.env.WBFM_NEXT_DIST_DIR || '.next';
}

/** 读取构建清单并汇总各路由初始 chunk 数/总字节 */
export function collectRouteSizes(root, nextDir = distDirName()) {
  const nextRoot = path.resolve(root, 'apps', 'web', nextDir);
  const manifestPath = path.join(nextRoot, 'app-build-manifest.json');
  if (!fs.existsSync(manifestPath)) return null;
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const sizes = new Map();
  const sizeOf = (rel) => {
    if (!sizes.has(rel)) {
      let bytes = 0;
      try {
        bytes = fs.statSync(path.join(nextRoot, rel)).size;
      } catch {
        bytes = 0;
      }
      sizes.set(rel, bytes);
    }
    return sizes.get(rel);
  };
  const routes = {};
  for (const [route, chunks] of Object.entries(manifest.pages ?? {})) {
    if (!Array.isArray(chunks)) continue;
    const unique = [...new Set(chunks)];
    const totalBytes = unique.reduce((sum, rel) => sum + sizeOf(rel), 0);
    routes[route] = { chunks: unique.length, totalBytes };
  }
  return { nextDir, routes };
}

/** 纯预算判定：缺失路由、超预算 */
export function evaluateBundleBudget(routes, budget) {
  const errors = [];
  for (const [route, limitKb] of Object.entries(budget.routes ?? {})) {
    const actual = routes[route];
    if (!actual) {
      errors.push(`预算路由在构建清单中不存在：${route}`);
      continue;
    }
    const limitBytes = Math.round(limitKb * 1024);
    if (actual.totalBytes > limitBytes) {
      const over = (actual.totalBytes - limitBytes) / 1024;
      errors.push(
        `${route} 初始 chunk 合计 ${(actual.totalBytes / 1024).toFixed(1)}KB，超预算 ${limitKb}KB（+${over.toFixed(1)}KB）`,
      );
    }
  }
  return errors;
}

function selfTest() {
  const check = (condition, message) => {
    if (!condition) throw new Error(`web-bundle-budget 自测失败：${message}`);
  };
  const budget = { routes: { '/a': 100, '/b': 100, '/c': 50 } };
  const routes = {
    '/a': { chunks: 2, totalBytes: 90 * 1024 },
    '/b': { chunks: 3, totalBytes: 120 * 1024 },
  };
  const errors = evaluateBundleBudget(routes, budget);
  check(errors.some((error) => error.includes('/b') && error.includes('超预算')), '应检出超预算路由');
  check(errors.some((error) => error.includes('不存在：/c')), '应检出清单缺失的预算路由');
  check(!errors.some((error) => error.includes('/a')), '预算内路由不应报错');
  const within = evaluateBundleBudget({ '/a': { chunks: 2, totalBytes: 100 * 1024 } }, { routes: { '/a': 100 } });
  check(within.length === 0, '等于预算应通过（≤ 预算）');
  check(collectRouteSizes('/nonexistent-root') === null, '无构建清单时应返回 null 供 SKIP');
  console.log('web-bundle-budget 自测通过（路由合计/超预算/缺失路由/边界/无清单跳过）');
}

function main() {
  const rootFlag = process.argv.indexOf('--root');
  const root = rootFlag >= 0 && process.argv[rootFlag + 1] ? path.resolve(process.argv[rootFlag + 1]) : ROOT;
  const budgetPath = path.join(root, BUDGET_REL);
  if (!fs.existsSync(budgetPath)) {
    console.error(`缺少 ${BUDGET_REL}；先建立路由首屏包体预算`);
    process.exit(2);
  }
  const budget = JSON.parse(fs.readFileSync(budgetPath, 'utf8'));
  const collected = collectRouteSizes(root);
  if (!collected) {
    if (!process.argv.includes('--json')) {
      console.log('web-bundle-budget check: SKIP（无构建清单；先执行 pnpm build:web）');
    }
    return;
  }
  const errors = evaluateBundleBudget(collected.routes, budget);
  const rows = Object.keys(budget.routes ?? {})
    .sort()
    .map((route) => ({
      route,
      budgetKb: budget.routes[route],
      actualKb: collected.routes[route] ? Number((collected.routes[route].totalBytes / 1024).toFixed(1)) : null,
      chunks: collected.routes[route]?.chunks ?? 0,
    }));
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ nextDir: collected.nextDir, rows, errors }, null, 2));
  }
  if (errors.length > 0) {
    console.error('web-bundle-budget 门禁失败（ARC-06）：首屏路由初始 chunk 超出预算');
    for (const error of errors) console.error(`  - ${error}`);
    console.error('处理：先排查回退（静态导入重型模块/词典/重复 runtime），再考虑在 scripts/.web-bundle-budget.json 评审调高预算。');
    process.exit(1);
  }
  if (!process.argv.includes('--json')) {
    const summary = rows.map((row) => `${row.route} ${row.actualKb}/${row.budgetKb}KB`).join('；');
    console.log(`web-bundle-budget check: PASS（${rows.length} 个路由，初始 chunk 未压缩合计：${summary}）`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--self-test')) selfTest();
  else main();
}
