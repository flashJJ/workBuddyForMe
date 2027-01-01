#!/usr/bin/env node
/**
 * 文件规模门禁（AC-2 / NFR-2）
 *
 * 扫描 apps/ 与 packages/ 下手写的 .ts/.tsx 文件，两档判定：
 * - warning（≥260 行）：热点预警，列出但不阻断（exit 0），让撞 300 红线前可见；
 * - error（>300 行）：硬门禁，exit 1。
 * 白名单（scripts/.lines-whitelist.json）仅允许配置/生成类文件，必须附理由，对两档同时放行；
    * 白名单条目可选配置 `maxLines`（允许增长上限）与 `reviewBy`（复核到期版本，如 "v7.73"）：
    * - 当前行数 > maxLines → 阻断（ENG-05）；
    * - 当前版本 ≥ reviewBy → 阻断（须复核续期或拆出白名单）；
    * - 白名单文件已回落到 260 行以下或文件不存在 → 阻断（陈旧条目须移除）。
 *
 * 用法：
 *   node scripts/check-file-lines.mjs             # 常规检查
 *   node scripts/check-file-lines.mjs --self-test # 内置自测
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = join(SCRIPT_DIR, '..');
const WARN_LIMIT = 260;
const LIMIT = 300;
const SCAN_DIRS = ['apps', 'packages'];
const IGNORED_DIR_NAMES = new Set([
  'node_modules',
  'dist',
  '.next',
  '.next-e2e',
  '.next-perf',
  'out',
  'coverage',
  'release',
  '.turbo',
  'test-results',
]);
const INCLUDE_EXTENSIONS = new Set(['.ts', '.tsx']);
const WHITELIST_NAME = '.lines-whitelist.json';
// 打包前归集的 standalone 副本（prepare-server 产物），不属于手写源码
const DESKTOP_RESOURCES_DIR = join(ROOT, 'apps', 'desktop', 'resources');

/** 递归收集待检查文件 */
function collectFiles(dir, acc = []) {
  if (!existsSync(dir)) return acc;
  if (dir === DESKTOP_RESOURCES_DIR) return acc;
  for (const entry of readdirSync(dir)) {
    if (IGNORED_DIR_NAMES.has(entry) || entry.startsWith('.next-')) continue;
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      collectFiles(full, acc);
    } else if (INCLUDE_EXTENSIONS.has(full.slice(full.lastIndexOf('.')))) {
      if (entry.endsWith('.d.ts')) continue;
      acc.push(full);
    }
  }
  return acc;
}

/** 统计物理行数（忽略文件末尾多余空行） */
function countLines(content) {
  if (content === '') return 0;
  const normalized = content.endsWith('\n') ? content.slice(0, -1) : content;
  return normalized.split(/\r?\n/).length;
}

/** 解析 "v7.36" / "7.34.0" 形式的版本号为 [major, minor, patch] */
function parseVersion(text) {
  const match = String(text ?? '').match(/^v?(\d+)\.(\d+)(?:\.(\d+))?/);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3] ?? 0)];
}

function compareVersions(a, b) {
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

function readCurrentVersion(root) {
  const pkgFile = join(root, 'package.json');
  if (!existsSync(pkgFile)) return [0, 0, 0];
  try {
    return parseVersion(JSON.parse(readFileSync(pkgFile, 'utf8')).version) ?? [0, 0, 0];
  } catch {
    return [0, 0, 0];
  }
}

/** reviewBy 语义：到该版本必须复核；当前版本 ≥ 到期版本即视为逾期 */
function isOverdue(reviewBy, current) {
  const due = parseVersion(reviewBy);
  if (!due) return false;
  return compareVersions(current, due) >= 0;
}

function loadWhitelist(root) {
  const file = join(root, 'scripts', WHITELIST_NAME);
  if (!existsSync(file)) return new Map();
  const parsed = JSON.parse(readFileSync(file, 'utf8'));
  const entries = Array.isArray(parsed) ? parsed : parsed.entries ?? [];
  const map = new Map();
  for (const item of entries) {
    if (!item?.path || !item.reason) {
      throw new Error(`白名单条目必须包含 path 与 reason：${JSON.stringify(item)}`);
    }
    if (item.maxLines !== undefined && (!Number.isInteger(item.maxLines) || item.maxLines <= 0)) {
      throw new Error(`白名单条目 maxLines 必须为正整数：${JSON.stringify(item)}`);
    }
    if (item.reviewBy !== undefined && !parseVersion(item.reviewBy)) {
      throw new Error(`白名单条目 reviewBy 必须为版本号（如 v7.36）：${JSON.stringify(item)}`);
    }
    map.set(item.path.split('/').join(sep), item);
  }
  return map;
}

/**
 * 执行检查，返回 { errors, warnings, whitelist }：
 * - warnings：260–299 行（含边界，仅预警）；恰好 300 行为合规红线边界，不预警；
 * - errors：超过 300 行（硬门禁）。白名单对两档同时放行；
 * - whitelist：{ exceeded, overdue, stale } 白名单治理项（ENG-05 起均阻断，由调用方按 hasBlockingWhitelistIssues 判定）：
 *   exceeded = 超过 maxLines；overdue = 到达/超过 reviewBy；stale = 已回落或文件不存在。
 */
export function runCheck(root, dirs = SCAN_DIRS) {
  const whitelist = loadWhitelist(root);
  const currentVersion = readCurrentVersion(root);
  const errors = [];
  const warnings = [];
  const whitelistIssues = { exceeded: [], overdue: [], stale: [] };
  const seenWhitelist = new Set();
  for (const dirName of dirs) {
    for (const file of collectFiles(join(root, dirName))) {
      const rel = relative(root, file);
      const lines = countLines(readFileSync(file, 'utf8'));
      const entry = whitelist.get(rel);
      if (entry) {
        seenWhitelist.add(rel);
        if (entry.maxLines !== undefined && lines > entry.maxLines) {
          whitelistIssues.exceeded.push({ file: rel, lines, maxLines: entry.maxLines });
        }
        if (entry.reviewBy !== undefined && isOverdue(entry.reviewBy, currentVersion)) {
          whitelistIssues.overdue.push({ file: rel, reviewBy: entry.reviewBy, lines });
        }
        if (lines < WARN_LIMIT) {
          whitelistIssues.stale.push({ file: rel, lines, reason: '已低于预警线，可移除白名单' });
        }
        continue;
      }
      if (lines > LIMIT) {
        errors.push({ file: rel, lines });
      } else if (lines >= WARN_LIMIT && lines < LIMIT) {
        warnings.push({ file: rel, lines });
      }
    }
  }
  // 白名单条目指向的文件未被扫到（已删除/改名）也算陈旧
  for (const rel of whitelist.keys()) {
    if (seenWhitelist.has(rel)) continue;
    if (existsSync(join(root, rel))) continue;
    whitelistIssues.stale.push({ file: rel, lines: 0, reason: '文件不存在，可移除白名单' });
  }
  return { errors, warnings, whitelist: whitelistIssues };
}

/** ENG-05：白名单治理项（超 maxLines / reviewBy 逾期 / 陈旧条目）任一存在即阻断 */
export function hasBlockingWhitelistIssues(issues) {
  return issues.exceeded.length > 0 || issues.overdue.length > 0 || issues.stale.length > 0;
}

function printWarnings(warnings) {
  if (warnings.length === 0) return;
  console.log(`\n预警：${warnings.length} 个文件达到 ${WARN_LIMIT} 行（建议拆分，不阻断）：`);
  for (const v of warnings) {
    console.log(`  ${v.lines} 行  ${v.file}`);
  }
  console.log('请择机抽纯函数/子组件拆分；确属技术阻塞的，在白名单登记并写明到期版本。');
}

function printViolations(violations) {
  console.error(`\n发现 ${violations.length} 个文件超过 ${LIMIT} 行（NFR-2）：`);
  for (const v of violations) {
    console.error(`  ${v.lines} 行  ${v.file}`);
  }
  console.error('\n请拆分为子组件/纯函数模块；确属配置或生成文件的，在 scripts/.lines-whitelist.json 登记理由。');
}

function printWhitelistIssues(issues) {
  const { exceeded, overdue, stale } = issues;
  if (exceeded.length > 0) {
    console.error(`\n白名单超 maxLines（阻断）：${exceeded.length} 个文件已超过登记的允许上限：`);
    for (const v of exceeded) {
      console.error(`  ${v.lines} 行（上限 ${v.maxLines}）  ${v.file}`);
    }
    console.error('请在拆分后同步收紧 scripts/.lines-whitelist.json 的 maxLines；不得只上调上限。');
  }
  if (overdue.length > 0) {
    console.error(`\n白名单复核逾期（阻断）：${overdue.length} 个文件已到/超过 reviewBy 版本：`);
    for (const v of overdue) {
      console.error(`  到期 ${v.reviewBy}，现 ${v.lines} 行  ${v.file}`);
    }
    console.error('请复核是否可拆分或移出白名单，并评审后更新 reviewBy 到下一个复核版本。');
  }
  if (stale.length > 0) {
    console.error(`\n白名单陈旧条目（阻断）：${stale.length} 条，请移除：`);
    for (const v of stale) {
      console.error(`  ${v.file}：${v.reason}`);
    }
  }
}

function selfTest() {
  const temp = mkdtempSync(join(tmpdir(), 'wbfm-lines-'));
  try {
    const dir = join(temp, 'apps', 'web', 'src');
    mkdirSync(dir, { recursive: true });
    const current = readCurrentVersion(temp);
    writeFileSync(join(temp, 'package.json'), JSON.stringify({ version: '7.35.0' }));
    const write = (name, lines) =>
      writeFileSync(join(dir, name), `${Array.from({ length: lines }, (_, i) => `line ${i + 1}`).join('\n')}\n`);
    write('over.tsx', LIMIT + 1); // 301：error
    write('exact.tsx', LIMIT); // 300：不预警（< 260 档外，且未超红线）
    write('warm.tsx', 275); // 260–300：warning
    write('warm-edge.tsx', WARN_LIMIT); // 恰好 260：也应预警
    if (compareVersions(current, [0, 0, 0]) !== 0) {
      throw new Error(`自测失败：无 package.json 时版本应回落 0.0.0，实际 ${JSON.stringify(current)}`);
    }

    const first = runCheck(temp, ['apps']);
    const has = (list, name) => list.some((v) => v.file.endsWith(name));
    if (first.errors.length !== 1 || !has(first.errors, 'over.tsx')) {
      throw new Error(`自测失败：期望仅 over.tsx 报 error，实际 ${JSON.stringify(first.errors)}`);
    }
    if (
      first.warnings.length !== 2 ||
      !has(first.warnings, 'warm.tsx') ||
      !has(first.warnings, 'warm-edge.tsx') ||
      has(first.warnings, 'exact.tsx')
    ) {
      throw new Error(`自测失败：warning 档应含 warm/warm-edge 且不含 exact，实际 ${JSON.stringify(first.warnings)}`);
    }

    const scriptsDir = join(temp, 'scripts');
    mkdirSync(scriptsDir, { recursive: true });
    writeFileSync(
      join(scriptsDir, WHITELIST_NAME),
      JSON.stringify([
        { path: 'apps/web/src/over.tsx', reason: '自测白名单：模拟生成文件' },
        { path: 'apps/web/src/warm.tsx', reason: '自测白名单：模拟登记的技术阻塞' },
      ]),
    );
    const second = runCheck(temp, ['apps']);
    if (second.errors.length !== 0 || second.warnings.length !== 1 || !has(second.warnings, 'warm-edge.tsx')) {
      throw new Error(
        `自测失败：白名单应同时放行两档（仅剩 warm-edge 预警），实际 ${JSON.stringify(second)}`,
      );
    }

    // ENG-05：白名单治理：maxLines 超限、reviewBy 逾期、回落到预警线以下 / 文件不存在 → 均阻断
    write('small.tsx', 10);
    writeFileSync(
      join(scriptsDir, WHITELIST_NAME),
      JSON.stringify([
        { path: 'apps/web/src/over.tsx', reason: '自测：maxLines 放行但超限告警', maxLines: LIMIT, reviewBy: 'v7.36' },
        { path: 'apps/web/src/warm.tsx', reason: '自测：reviewBy 已逾期', maxLines: 400, reviewBy: 'v7.30' },
        { path: 'apps/web/src/small.tsx', reason: '自测：陈旧条目', maxLines: 300, reviewBy: 'v7.36' },
        { path: 'apps/web/src/gone.tsx', reason: '自测：文件不存在', maxLines: 300, reviewBy: 'v7.36' },
      ]),
    );
    const third = runCheck(temp, ['apps']);
    const wl = third.whitelist;
    if (
      third.errors.length !== 0 ||
      wl.exceeded.length !== 1 ||
      !wl.exceeded[0].file.endsWith('over.tsx') ||
      wl.exceeded[0].maxLines !== LIMIT ||
      wl.overdue.length !== 1 ||
      !wl.overdue[0].file.endsWith('warm.tsx') ||
      wl.stale.length !== 2 ||
      !wl.stale.some((v) => v.file.endsWith('small.tsx')) ||
      !wl.stale.some((v) => v.file.endsWith('gone.tsx'))
    ) {
      throw new Error(`自测失败：白名单治理告警不符合预期，实际 ${JSON.stringify(third)}`);
    }
    if (!hasBlockingWhitelistIssues(third.whitelist)) {
      throw new Error('自测失败：存在超限/逾期/陈旧白名单项时应判定为阻断');
    }
    if (hasBlockingWhitelistIssues(second.whitelist)) {
      throw new Error('自测失败：无治理问题时不应判定为阻断');
    }

    console.log(
      'check-file-lines 自测通过（300 硬门禁 + 260 预警档 + 阈值边界 + 白名单双档放行 + maxLines/reviewBy/陈旧阻断）',
    );
    return true;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

const isSelfTest = process.argv.includes('--self-test');
if (isSelfTest) {
  selfTest();
} else {
  const { errors, warnings, whitelist } = runCheck(ROOT);
  printWarnings(warnings);
  printWhitelistIssues(whitelist);
  const whitelistBlocking = hasBlockingWhitelistIssues(whitelist);
  if (errors.length > 0) {
    printViolations(errors);
    process.exit(1);
  }
  if (whitelistBlocking) {
    console.error('\n文件行数门禁失败：白名单治理项阻断（超 maxLines / reviewBy 逾期 / 陈旧条目）');
    process.exit(1);
  }
  console.log(`文件行数检查通过：所有手写 .ts/.tsx 文件均 ≤ ${LIMIT} 行（≥${WARN_LIMIT} 行已在上方预警列出）。`);
}
