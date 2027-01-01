#!/usr/bin/env node
/**
 * ENG-05：基线 reviewBy 续期自动提醒（只读，不改基线、不阻断）。
 *
 * 扫描 scripts/ 下带 reviewBy 的基线/白名单 JSON，按 root package.json 当前版本分类：
 * - expired：当前版本 ≥ reviewBy（对应 check:* 门禁通常会阻断，须复核/清理/续期）；
 * - due-soon：距当前 minor ≤ SOON_MINORS（默认 3，即接下来的 3 个 minor 版本内到期）；
 * - scheduled：更远期；
 * - unknown：reviewBy 无法解析（提示修正）。
 *
 * 用法：node scripts/review-reminders.mjs [--json] [--soon <n>] [--root <dir>]
 * CI 将 Markdown 输出追加到 GITHUB_STEP_SUMMARY（人类提醒）；阻断由各 check:* 负责。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const SOON_MINORS = 3;

/** 解析 reviewBy/当前版本：接受 `7.73`、`v7.80`、`7.70.3`；无法解析返回 null */
export function parseReviewVersion(value) {
  const match = /^v?(\d+)\.(\d+)(?:\.(\d+))?$/.exec(String(value ?? '').trim());
  if (!match) return null;
  return { major: Number(match[1]), minor: Number(match[2]), patch: match[3] ? Number(match[3]) : 0 };
}

const versionIndex = (version) => version.major * 1000 + version.minor;

/** 递归收集 JSON 中所有带 reviewBy 的对象（数组索引/嵌套路径写入 path，供提醒定位） */
export function collectReviewItems(data, source, pointer = '', items = []) {
  if (Array.isArray(data)) {
    data.forEach((value, index) => {
      const nextPath = pointer ? `${pointer}[${index}]` : `[${index}]`;
      collectReviewItems(value, source, nextPath, items);
    });
    return items;
  }
  if (!data || typeof data !== 'object') return items;
  if (typeof data.reviewBy === 'string') {
    items.push({
      source,
      path: pointer || '(root)',
      reviewBy: data.reviewBy,
      hint: String(
        data.reason ?? data.note ?? data.path ?? data.file ?? data.edge ?? data.name ?? data.dir ?? '',
      ),
    });
  }
  for (const [key, value] of Object.entries(data)) {
    if (key === 'reviewBy') continue;
    collectReviewItems(value, source, pointer ? `${pointer}.${key}` : key, items);
  }
  return items;
}

/** 扫描 scripts/*.json；非 JSON 或损坏文件安全跳过 */
export function scanReviewItems(root = ROOT) {
  const dir = path.join(root, 'scripts');
  if (!fs.existsSync(dir)) return [];
  const items = [];
  for (const file of fs.readdirSync(dir).filter((name) => name.endsWith('.json')).sort()) {
    let data;
    try {
      data = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
    } catch {
      continue;
    }
    collectReviewItems(data, file, '', items);
  }
  return items;
}

/** 按当前版本分类；返回排序后的 expired / dueSoon / scheduled / unknown 列表 */
export function classifyReviewItems(items, currentVersion, soonMinors = SOON_MINORS) {
  const current = parseReviewVersion(currentVersion);
  const buckets = { expired: [], dueSoon: [], scheduled: [], unknown: [] };
  for (const item of items) {
    const due = parseReviewVersion(item.reviewBy);
    if (!current || !due) {
      buckets.unknown.push({ ...item, dueIndex: Number.POSITIVE_INFINITY });
      continue;
    }
    const currentIndex = versionIndex(current);
    const dueIndex = versionIndex(due);
    const distance = dueIndex - currentIndex;
    const enriched = { ...item, dueIndex, distance };
    if (distance <= 0) buckets.expired.push(enriched);
    else if (distance <= soonMinors * 1) buckets.dueSoon.push(enriched);
    else buckets.scheduled.push(enriched);
  }
  for (const list of Object.values(buckets)) {
    list.sort(
      (a, b) =>
        a.dueIndex - b.dueIndex || a.source.localeCompare(b.source) || a.path.localeCompare(b.path),
    );
  }
  return buckets;
}

const escapeCell = (value, max = 80) =>
  String(value).replace(/\s+/g, ' ').replace(/\|/g, '\\|').slice(0, max);

function groupBy(list, keyOf) {
  const groups = new Map();
  for (const item of list) {
    const key = keyOf(item);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  return groups;
}

/** 渲染 Job Summary / Markdown；同时返回分类结果供 --json 与测试使用 */
export function renderReviewReminders({ currentVersion, items, soonMinors = SOON_MINORS }) {
  const rows = classifyReviewItems(items, currentVersion, soonMinors);
  const sources = new Set(items.map((item) => item.source));
  const lines = ['### 基线 reviewBy 续期提醒（ENG-05）', ''];
  lines.push(
    `当前版本 v${currentVersion}；扫描 ${sources.size} 个来源 / ${items.length} 条 reviewBy：` +
      `已到期 **${rows.expired.length}**、临近到期（≤${soonMinors} 个 minor）**${rows.dueSoon.length}**、` +
      `排期 **${rows.scheduled.length}**` +
      (rows.unknown.length > 0 ? `、无法解析 **${rows.unknown.length}**` : '') +
      '。',
  );
  if (items.length === 0) lines.push('', '未发现带 reviewBy 的基线条目。');
  if (rows.expired.length > 0) {
    lines.push(
      '',
      '#### 已到期（相关门禁已阻断，须复核 / 清理 / 续期）',
      '',
      '| 到期版本 | 来源 | 条目 | 说明 |',
      '|---|---|---|---|',
    );
    for (const item of rows.expired) {
      lines.push(`| ${escapeCell(item.reviewBy)} | ${item.source} | ${escapeCell(item.path)} | ${escapeCell(item.hint, 70)} |`);
    }
  }
  if (rows.unknown.length > 0) {
    lines.push(
      '',
      '#### 无法解析 reviewBy（请修正格式为 `7.xx` / `v7.xx`）',
      '',
      '| reviewBy | 来源 | 条目 |',
      '|---|---|---|',
    );
    for (const item of rows.unknown) {
      lines.push(`| ${escapeCell(item.reviewBy)} | ${item.source} | ${escapeCell(item.path)} |`);
    }
  }
  if (rows.dueSoon.length > 0) {
    lines.push(
      '',
      '#### 临近到期（建议提前安排复核 / 拆分 / 续期）',
      '',
      '| 到期版本 | 来源 | 条数 | 条目 |',
      '|---|---|---:|---|',
    );
    for (const group of groupBy(rows.dueSoon, (item) => `${item.dueIndex}|${item.source}`).values()) {
      const paths = group.map((item) => item.path);
      const shown = paths.slice(0, 6).join(', ') + (paths.length > 6 ? ` …（共 ${paths.length} 条）` : '');
      lines.push(`| ${escapeCell(group[0].reviewBy)} | ${group[0].source} | ${group.length} | ${escapeCell(shown, 140)} |`);
    }
  }
  if (rows.scheduled.length > 0) {
    lines.push('', '#### 排期中（按到期版本 / 来源汇总）', '', '| 到期版本 | 来源 | 条数 |', '|---|---|---:|');
    for (const group of groupBy(rows.scheduled, (item) => `${item.dueIndex}|${item.source}`).values()) {
      lines.push(`| ${escapeCell(group[0].reviewBy)} | ${group[0].source} | ${group.length} |`);
    }
  }
  lines.push(
    '',
    '> 只读提醒：不修改基线、不阻断；阻断由各 `check:*` 的 reviewBy 到期校验负责（structure / lines / env-contract / feature-deps / route-db / core-domains 等）。',
  );
  return { markdown: lines.join('\n'), rows };
}

function main() {
  const args = process.argv.slice(2);
  const rootFlag = args.indexOf('--root');
  const root = rootFlag >= 0 && args[rootFlag + 1] ? path.resolve(args[rootFlag + 1]) : ROOT;
  const soonFlag = args.indexOf('--soon');
  const soonMinors = soonFlag >= 0 && args[soonFlag + 1] ? Number(args[soonFlag + 1]) : SOON_MINORS;
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const items = scanReviewItems(root);
  const { markdown, rows } = renderReviewReminders({
    currentVersion: pkg.version,
    items,
    soonMinors: Number.isFinite(soonMinors) ? soonMinors : SOON_MINORS,
  });
  if (args.includes('--json')) {
    console.log(
      JSON.stringify(
        {
          currentVersion: pkg.version,
          soonMinors,
          counts: {
            total: items.length,
            expired: rows.expired.length,
            dueSoon: rows.dueSoon.length,
            scheduled: rows.scheduled.length,
            unknown: rows.unknown.length,
          },
          expired: rows.expired,
          dueSoon: rows.dueSoon,
          scheduled: rows.scheduled,
          unknown: rows.unknown,
        },
        null,
        2,
      ),
    );
    return;
  }
  console.log(markdown);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
