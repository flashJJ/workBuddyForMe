#!/usr/bin/env node
/**
 * v7.70 ARC-04：应用层路由直连数据库/仓储门禁。
 *
 * - 扫描 apps/web/src/app/api/**\/route.ts（非测试）；
 * - 直接 import @wbfm/database 或调用 create*Repository( 的路由视为“直连”，必须冻结在
 *   scripts/.route-db-baseline.json（带 reviewBy）；新增未登记路由失败；
 * - 基线只减不增：已迁移到 core 服务的路由必须 --update 下调基线，否则报陈旧；
 * - 到期未迁移/未续评失败；--list 打印现状；--self-test 覆盖未登记/陈旧/到期。
 *
 * 用法：
 *   node scripts/check-route-db.mjs [--list]
 *   node scripts/check-route-db.mjs --update   # 仅用于首次冻结或迁移后下调基线
 *   node scripts/check-route-db.mjs --self-test
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASELINE_REL = 'scripts/.route-db-baseline.json';
const API_DIR = 'apps/web/src/app/api';
const DB_IMPORT_RE = /(?:from\s+['"]@wbfm\/database['"]|import\(\s*['"]@wbfm\/database['"]\s*\)|require\(\s*['"]@wbfm\/database['"]\s*\))/;
const REPO_CALL_RE = /\bcreate[A-Za-z0-9_]*Repository\s*\(/;

function walkRoutes(dir, acc = []) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return acc;
  }
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.next') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkRoutes(full, acc);
    else if (entry.name === 'route.ts' || entry.name === 'route.tsx') acc.push(full);
  }
  return acc;
}

/** 扫描全部 API 路由，返回 { total, direct }（direct 为相对路径数组） */
export function scanRouteDb(root) {
  const files = walkRoutes(path.join(root, API_DIR));
  const direct = [];
  let total = 0;
  for (const file of files) {
    const rel = path.relative(root, file).split(path.sep).join('/');
    if (/\.(test|spec)\./.test(rel)) continue;
    total += 1;
    const text = fs.readFileSync(file, 'utf8');
    if (DB_IMPORT_RE.test(text) || REPO_CALL_RE.test(text)) direct.push(rel);
  }
  return { total, direct: direct.sort() };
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

/** 纯分类：未登记直连路由、已迁移但基线未下调的路由、到期基线 */
export function classifyRouteDb(actualFiles, baselineEntries, version) {
  const baselineMap = new Map((baselineEntries ?? []).map((entry) => [entry.file, entry]));
  const actual = new Set(actualFiles ?? []);
  const unregistered = [...actual].filter((file) => !baselineMap.has(file)).sort();
  const stale = [];
  const expired = [];
  for (const entry of baselineEntries ?? []) {
    if (!actual.has(entry.file)) {
      stale.push(entry.file);
      continue;
    }
    if (entry.reviewBy && versionAtLeast(version, entry.reviewBy)) expired.push(entry.file);
  }
  return { unregistered, stale: stale.sort(), expired: expired.sort() };
}

function selfTest() {
  const baseline = [
    { file: 'apps/web/src/app/api/a/route.ts', reviewBy: '7.72' },
    { file: 'apps/web/src/app/api/b/route.ts', reviewBy: '7.71' },
  ];
  const check = (condition, message) => {
    if (!condition) throw new Error(`route-db 自测失败：${message}`);
  };
  const result = classifyRouteDb(
    ['apps/web/src/app/api/a/route.ts', 'apps/web/src/app/api/c/route.ts'],
    baseline,
    '7.70.0',
  );
  check(result.unregistered.length === 1 && result.unregistered[0].endsWith('/c/route.ts'), '应只检出新增未登记直连路由');
  check(result.stale.length === 1 && result.stale[0].endsWith('/b/route.ts'), '已消失的基线应计入陈旧');
  check(result.expired.length === 0, '未到期基线不应报错');
  const late = classifyRouteDb(['apps/web/src/app/api/a/route.ts'], baseline, '7.72.0');
  check(late.expired.length === 1 && late.expired[0].endsWith('/a/route.ts'), '到期且仍在直连的基线应报错');
  console.log('route-db 自测通过（未登记直连/基线陈旧/到期复核）');
}

function main() {
  const rootFlag = process.argv.indexOf('--root');
  const root = rootFlag >= 0 && process.argv[rootFlag + 1] ? path.resolve(process.argv[rootFlag + 1]) : ROOT;
  const baselinePath = path.join(root, BASELINE_REL);
  const { total, direct } = scanRouteDb(root);
  const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  if (process.argv.includes('--update')) {
    const existing = fs.existsSync(baselinePath)
      ? new Map(
          (JSON.parse(fs.readFileSync(baselinePath, 'utf8')).routes ?? []).map((entry) => [entry.file, entry]),
        )
      : new Map();
    const routes = direct.map((file) => {
      const entry = existing.get(file);
      return {
        file,
        reviewBy: entry?.reviewBy ?? '7.72',
        reason: entry?.reason ?? '存量路由直连 database/仓储，冻结待按 ARC-04 分批沉淀到 core 服务',
      };
    });
    fs.writeFileSync(
      baselinePath,
      `${JSON.stringify(
        {
          version: 1,
          generatedAt: new Date().toISOString(),
          note: 'v7.70 ARC-04：应用层路由直连 database/仓储基线（只减不增）。新增直连路由由 check:route-db 拒绝；迁移到 core 服务后运行 --update 下调基线；reviewBy 到期须迁移或重新评审。',
          routes,
        },
        null,
        2,
      )}\n`,
      'utf8',
    );
    console.log(`已写入路由直连基线：${routes.length} 个路由（扫描 ${total} 个）`);
    return;
  }
  if (!fs.existsSync(baselinePath)) {
    console.error(`缺少 ${BASELINE_REL}；先运行 node scripts/check-route-db.mjs --update`);
    process.exit(2);
  }
  const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
  const entries = baseline.routes ?? [];
  const { unregistered, stale, expired } = classifyRouteDb(direct, entries, version);
  if (process.argv.includes('--list')) {
    const frozen = new Set(entries.map((entry) => entry.file));
    for (const file of direct) console.log(`${frozen.has(file) ? 'baseline' : 'UNREGISTERED'}  ${file}`);
    for (const file of stale) console.log(`STALE  ${file}`);
  }
  let failed = false;
  const fail = (title, lines, hint) => {
    failed = true;
    console.error(`\n${title}`);
    for (const line of lines) console.error(`  ${line}`);
    if (hint) console.error(`处理：${hint}`);
  };
  if (expired.length > 0) {
    fail(
      'route-db 门禁失败：直连路由基线已到 reviewBy，需迁移到 core 服务或重新评审',
      expired.map((file) => `${file}`),
      '优先把数据库/仓储访问下沉到 core 服务并 --update 下调基线；确需续期须说明理由并更新 reviewBy。',
    );
  }
  if (unregistered.length > 0) {
    fail(
      'route-db 门禁失败：出现未登记的路由直连 database/仓储（ARC-04）',
      unregistered,
      '路由只做参数解析/响应装配；读写在 core 服务中实现（参考 flows/[id]、agent/runs、voice/settings 首批迁移），不要新增直连。',
    );
  }
  if (stale.length > 0) {
    fail(
      'route-db 门禁失败：基线路由已不再直连 database/仓储（只减不增）',
      stale,
      '运行 node scripts/check-route-db.mjs --update 下调基线。',
    );
  }
  if (failed) process.exit(1);
  console.log(
    `route-db check: PASS（扫描 ${total} 个路由；直连 database/仓储 ${direct.length} 个，冻结基线 ${entries.length} 个，` +
      `均为存量；新增未登记 0）`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--self-test')) selfTest();
  else main();
}
