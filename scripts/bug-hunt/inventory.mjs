#!/usr/bin/env node
/**
 * v7.69 M0：Bug Hunt 只读清单生成器。
 *
 * 读取最近 git 提交与变更文件，映射到 7 个固定排查视角，输出本轮审计工作单。
 * 只读、不改仓库、不创建 WorkItem/worktree；配合 docs/runbooks/bug-hunt.md 使用。
 *
 * 用法：
 *   pnpm bughunt:inventory                 # 最近 20 个提交 / 3 个视角建议
 *   pnpm bughunt:inventory --since v7.67   # 指定范围（git log since）
 *   pnpm bughunt:inventory --json          # 机器可读输出
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

export const ANGLES = [
  { id: 'contract', label: '跨层契约', patterns: [/bridges\//, /preload\//, /internal\//, /shared\/src\/schemas/, /chat-session\.types/, /observation.*types|types.*observation/] },
  { id: 'failure', label: '失败路径', patterns: [/observation\/runner|runtime\.ts/, /proposal|use-chat-turn/, /host-manager|sandbox/, /catch|error/] },
  { id: 'concurrency', label: '并发与时序', patterns: [/scheduler|arbiter|runtime\.ts|runner\/tick/, /use-.*observation|responder|queue/, /host-manager|host-tasks/] },
  { id: 'lifecycle', label: '生命周期清理', patterns: [/use-.*\.tsx?$|use-pet|use-observation|use-chat/, /bootstrap|bridge|shutdown|cleanup/] },
  { id: 'privacy', label: '隐私与安全边界', patterns: [/capture|mask|overlay|observation\/prompt|vision-target/, /internal-route|sandbox\/src|acl|appcontainer|auth/] },
  { id: 'limits', label: '资源与边界上限', patterns: [/queue|prompt|analyze|internal-route|host-manager|transport/] },
  { id: 'platform', label: '平台与 UI 呈现', patterns: [/computer\/control|multi.*display|displayGeometry|observation-status-panel|pet-stage/, /\.css$|ui\//] },
];

export function classifyFile(file) {
  const normalized = file.replace(/\\/g, '/');
  const matched = [];
  for (const angle of ANGLES) {
    if (angle.patterns.some((pattern) => pattern.test(normalized))) {
      matched.push(angle.id);
    }
  }
  return matched.length > 0 ? matched : ['general'];
}

export function parseGitLog(text) {
  const commits = [];
  let current = null;
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('__COMMIT__')) {
      const [hash = '', date = '', subject = ''] = line.replace('__COMMIT__', '').split('|');
      current = { hash, date, subject, files: [] };
      commits.push(current);
    } else if (current) {
      current.files.push(line.replace(/\\/g, '/'));
    }
  }
  return commits;
}

export function summarize(commits) {
  const fileCounts = new Map();
  const angleCounts = new Map();
  for (const commit of commits) {
    for (const file of new Set(commit.files)) {
      fileCounts.set(file, (fileCounts.get(file) ?? 0) + 1);
      for (const angle of classifyFile(file)) {
        angleCounts.set(angle, (angleCounts.get(angle) ?? 0) + 1);
      }
    }
  }
  const files = [...fileCounts.entries()]
    .map(([file, changes]) => ({ file, changes, angles: classifyFile(file) }))
    .sort((a, b) => b.changes - a.changes || a.file.localeCompare(b.file));
  const angles = [...angleCounts.entries()]
    .map(([id, hits]) => ({ id, label: ANGLES.find((item) => item.id === id)?.label ?? id, hits }))
    .sort((a, b) => b.hits - a.hits);
  return { files, angles };
}

export function readRegistryStats(root = ROOT) {
  const file = join(root, 'docs', 'wiki', 'bug-registry.md');
  if (!existsSync(file)) return { total: 0, latest: null };
  const ids = [...readFileSync(file, 'utf8').matchAll(/^\|\s*(B-\d+)\s*\|/gm)].map((match) => match[1]);
  return { total: ids.length, latest: ids.at(-1) ?? null };
}

export function renderReport({ since, commits, files, angles, registry }) {
  const lines = [
    '# Bug Hunt 审计工作单',
    '',
    `- 范围：${since ? `since ${since}` : '最近提交'}（${commits.length} 个提交，${files.length} 个变更文件）`,
    `- 指南：docs/runbooks/bug-hunt.md；现有缺陷 ${registry.total} 条，最新 ${registry.latest ?? '无'}`,
    '',
    '## 建议重点视角',
    '',
    '| 视角 | 命中文件数 |',
    '|---|---|',
    ...angles.slice(0, 5).map((angle) => `| ${angle.label}（${angle.id}） | ${angle.hits} |`),
    '',
    '## 最近提交',
    '',
    '| 提交 | 日期 | 主题 |',
    '|---|---|---|',
    ...commits.slice(0, 10).map((commit) => `| \`${commit.hash}\` | ${commit.date} | ${commit.subject.replace(/\|/g, '/')} |`),
    '',
    '## 变更文件与视角',
    '',
    '| 文件 | 变更次数 | 风险视角 |',
    '|---|---|---|',
    ...files.slice(0, 40).map((item) => `| \`${item.file}\` | ${item.changes} | ${item.angles.join(', ')} |`),
    '',
    '## 收尾检查',
    '',
    '- [ ] 每个确认问题补 B-xxx 与可复现条件/根因/最小修复/回归测试',
    '- [ ] 定向测试 + `pnpm check` 通过；假阳性已剔除并说明',
    '- [ ] 更新 bug-registry、版本 tasks 与知识索引（refresh/build/check）',
    '',
  ];
  return lines.join('\n');
}

function parseArgs(argv) {
  const args = { since: '', limit: 20, json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--json') args.json = true;
    else if (token === '--since') args.since = argv[++i] ?? '';
    else if (token === '--limit') args.limit = Number(argv[++i]) || 20;
    else if (token === '--help' || token === '-h') args.help = true;
  }
  return args;
}

function gitLog(root, { since, limit }) {
  const format = '__COMMIT__%h|%ad|%s';
  const args = ['log', `-n${limit}`, `--pretty=format:${format}`, '--date=short', '--name-only'];
  if (since) args.push(`${since}..HEAD`);
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' });
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log('Usage: pnpm bughunt:inventory [--since <ref>] [--limit <n>] [--json]');
    return;
  }
  let text = '';
  try {
    text = gitLog(ROOT, args);
  } catch {
    console.error('无法读取 git 历史；请在 workBuddyForMe 仓库内运行。');
    process.exitCode = 1;
    return;
  }
  const commits = parseGitLog(text);
  const { files, angles } = summarize(commits);
  const registry = readRegistryStats(ROOT);
  if (args.json) {
    console.log(JSON.stringify({ since: args.since || null, commits, files, angles, registry }, null, 2));
    return;
  }
  console.log(renderReport({ since: args.since, commits, files, angles, registry }));
}

const invoked = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (invoked) main();
