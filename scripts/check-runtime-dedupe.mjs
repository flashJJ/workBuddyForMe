#!/usr/bin/env node
/**
 * v7.70 ARC-05：客户端运行时去重 / 包体预算门禁（构建后）。
 *
 * 背景：workspace 包（shared/core/motion/sandbox）构建时若内联 zod，客户端会随多个
 * dist 副本各带一份 Zod runtime（v7.70 初测 3 个 chunk ≈170KB）。tsup 已外置 zod，
 * 交由宿主（Next/webpack 或 Node）单实例解析；本门禁防止回退。
 *
 * 检查项（对应产物不存在时跳过，未构建的 check job 自动 SKIP）：
 * 1) packages/<pkg>/dist 下 .mjs/.cjs 不得内联 zod runtime（tsup external 回归）；
 * 2) apps/web/.next/static/chunks 下含 zod runtime 的 chunk 数 ≤ maxChunks（默认 1）；
 * 3) 上述 chunk 总字节数 ≤ maxBytes（预算见 scripts/.bundle-runtime-budget.json）；
 * 4) --json 输出机器可读报告（chunk 数/总字节/明细/dist 命中）。
 *
 * 用法：
 *   node scripts/check-runtime-dedupe.mjs [--json] [--root <dir>]
 *   node scripts/check-runtime-dedupe.mjs --self-test
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BUDGET_REL = 'scripts/.bundle-runtime-budget.json';
const ZOD_RUNTIME_RE = /this\.name\s*=\s*["']ZodError["']/g;

function walkFiles(dir, predicate, acc = []) {
  if (!fs.existsSync(dir)) return acc;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, predicate, acc);
    else if (predicate(full)) acc.push(full);
  }
  return acc;
}

/** 统计文本中 zod runtime 构造定义出现次数（>0 即包含一份内联运行时） */
export function countZodRuntime(text) {
  return (text.match(ZOD_RUNTIME_RE) ?? []).length;
}

/** 扫描 packages/<pkg>/dist 中内联 zod 的文件（应为空） */
export function scanDistZod(root) {
  const pkgsDir = path.join(root, 'packages');
  if (!fs.existsSync(pkgsDir)) return [];
  const hits = [];
  for (const pkg of fs.readdirSync(pkgsDir, { withFileTypes: true })) {
    if (!pkg.isDirectory()) continue;
    const dist = path.join(pkgsDir, pkg.name, 'dist');
    for (const file of walkFiles(dist, (name) => name.endsWith('.mjs') || name.endsWith('.cjs'))) {
      const text = fs.readFileSync(file, 'utf8');
      const count = countZodRuntime(text);
      if (count > 0) {
        hits.push({
          file: path.relative(root, file).split(path.sep).join('/'),
          count,
          bytes: Buffer.byteLength(text),
        });
      }
    }
  }
  return hits.sort((a, b) => a.file.localeCompare(b.file));
}

/** 扫描 web 客户端 chunks 中含 zod runtime 的 chunk（distDir 相对 apps/web 或绝对路径） */
export function scanWebZod(root, distDir = '.next') {
  const chunksDir = path.resolve(root, 'apps', 'web', distDir, 'static', 'chunks');
  const hits = [];
  for (const file of walkFiles(chunksDir, (name) => name.endsWith('.js'))) {
    const text = fs.readFileSync(file, 'utf8');
    const count = countZodRuntime(text);
    if (count > 0) {
      hits.push({
        file: path.relative(root, file).split(path.sep).join('/'),
        name: path.basename(file),
        count,
        bytes: Buffer.byteLength(text),
      });
    }
  }
  return { chunksDir, hits: hits.sort((a, b) => b.bytes - a.bytes) };
}

/** 纯预算判定：dist 内联、chunk 数量、含 runtime chunk 总字节 */
export function evaluateRuntimeBudget({ distHits, webHits, budget, artifacts }) {
  const errors = [];
  const zodBudget = budget.runtimes?.zod ?? { maxChunks: 1, maxBytes: 98304 };
  const totalBytes = webHits.reduce((sum, hit) => sum + hit.bytes, 0);
  if (artifacts.dist) {
    for (const hit of distHits) {
      errors.push(`dist 内联 zod runtime：${hit.file}（${hit.bytes} bytes）——请确认 tsup external 包含 zod`);
    }
  }
  if (artifacts.web) {
    if (webHits.length > zodBudget.maxChunks) {
      const detail = webHits.map((hit) => `${hit.name} ${hit.bytes}B`).join('、');
      errors.push(`客户端 zod runtime 出现在 ${webHits.length} 个 chunk（预算 ≤ ${zodBudget.maxChunks}）：${detail}`);
    }
    if (totalBytes > zodBudget.maxBytes) {
      errors.push(`含 zod runtime 的客户端 chunk 合计 ${totalBytes} bytes（预算 ≤ ${zodBudget.maxBytes}）`);
    }
  }
  return { errors, zodBudget, totalBytes };
}

function selfTest() {
  const check = (condition, message) => {
    if (!condition) throw new Error(`runtime-dedupe 自测失败：${message}`);
  };
  check(
    countZodRuntime('class ZodError extends Error { constructor(e){ this.name="ZodError"; } }') === 1,
    '应识别 zod runtime 构造定义',
  );
  check(countZodRuntime('const name = "ZodError"') === 0, '仅字符串引用不应计为内联 runtime');
  const budget = { runtimes: { zod: { maxChunks: 1, maxBytes: 1000 } } };
  const ok = evaluateRuntimeBudget({
    distHits: [],
    webHits: [{ name: 'a.js', bytes: 500, count: 1 }],
    budget,
    artifacts: { dist: true, web: true },
  });
  check(ok.errors.length === 0, '单 chunk 且预算内应通过');
  const dup = evaluateRuntimeBudget({
    distHits: [],
    webHits: [
      { name: 'a.js', bytes: 400, count: 1 },
      { name: 'b.js', bytes: 400, count: 1 },
    ],
    budget,
    artifacts: { dist: true, web: true },
  });
  check(dup.errors.some((error) => error.includes('2 个 chunk')), '应检出重复 runtime chunk');
  const overBudget = evaluateRuntimeBudget({
    distHits: [],
    webHits: [{ name: 'a.js', bytes: 1500, count: 1 }],
    budget,
    artifacts: { dist: true, web: true },
  });
  check(overBudget.errors.some((error) => error.includes('合计 1500 bytes')), '应检出 chunk 总字节超预算');
  const inline = evaluateRuntimeBudget({
    distHits: [{ file: 'packages/shared/dist/index.mjs', bytes: 100, count: 1 }],
    webHits: [],
    budget,
    artifacts: { dist: true, web: true },
  });
  check(inline.errors.some((error) => error.includes('dist 内联 zod runtime')), '应检出 dist 内联 runtime');
  const skip = evaluateRuntimeBudget({
    distHits: [],
    webHits: [],
    budget,
    artifacts: { dist: false, web: false },
  });
  check(skip.errors.length === 0, '无产物时应跳过');
  console.log('runtime-dedupe 自测通过（zod 识别/重复 chunk 检出/dist 内联检出/预算超限/未构建跳过）');
}

function main() {
  const rootFlag = process.argv.indexOf('--root');
  const root = rootFlag >= 0 && process.argv[rootFlag + 1] ? path.resolve(process.argv[rootFlag + 1]) : ROOT;
  const budgetPath = path.join(root, BUDGET_REL);
  if (!fs.existsSync(budgetPath)) {
    console.error(`缺少 ${BUDGET_REL}；先建立运行时预算`);
    process.exit(2);
  }
  const budget = JSON.parse(fs.readFileSync(budgetPath, 'utf8'));
  const distDir = process.env.WBFM_NEXT_DIST_DIR || '.next';
  const pkgsDir = path.join(root, 'packages');
  const distExists =
    fs.existsSync(pkgsDir) &&
    fs.readdirSync(pkgsDir, { withFileTypes: true }).some(
      (entry) => entry.isDirectory() && fs.existsSync(path.join(pkgsDir, entry.name, 'dist')),
    );
  const chunksDir = path.resolve(root, 'apps', 'web', distDir, 'static', 'chunks');
  const artifacts = { dist: distExists, web: fs.existsSync(chunksDir) };
  const distHits = artifacts.dist ? scanDistZod(root) : [];
  const webScan = artifacts.web ? scanWebZod(root, distDir) : { hits: [] };
  const { errors, zodBudget, totalBytes } = evaluateRuntimeBudget({
    distHits,
    webHits: webScan.hits,
    budget,
    artifacts,
  });
  if (process.argv.includes('--json')) {
    console.log(
      JSON.stringify(
        {
          artifacts,
          zod: { chunks: webScan.hits.length, totalBytes, budget: zodBudget, hits: webScan.hits },
          distHits,
          errors,
        },
        null,
        2,
      ),
    );
  }
  if (!artifacts.dist && !artifacts.web) {
    if (!process.argv.includes('--json')) {
      console.log('runtime-dedupe check: SKIP（无构建产物；先执行 pnpm build:web）');
    }
    return;
  }
  if (errors.length > 0) {
    console.error('runtime-dedupe 门禁失败（ARC-05）：客户端/包产物出现重复或内联运行时');
    for (const error of errors) console.error(`  - ${error}`);
    console.error(
      '处理：在对应包 tsup.config.ts 的 external 中加入 zod（交由宿主单实例解析）；预算见 scripts/.bundle-runtime-budget.json。',
    );
    process.exit(1);
  }
  if (!process.argv.includes('--json')) {
    console.log(
      `runtime-dedupe check: PASS（zod：客户端 ${webScan.hits.length}/${zodBudget.maxChunks} 个 chunk，合计 ${totalBytes}/${zodBudget.maxBytes} bytes；` +
        `dist 内联 ${distHits.length}；产物范围：${artifacts.dist ? 'dist' : '无 dist'} + ${artifacts.web ? 'web chunks' : '无 web chunks'}）`,
    );
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--self-test')) selfTest();
  else main();
}
