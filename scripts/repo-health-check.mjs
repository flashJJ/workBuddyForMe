#!/usr/bin/env node
// 仓库健康检查与本地缓存 dry-run 统计（v7.17；默认只读，不删除任何文件）。
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const POLICY_REL = 'scripts/.repo-health-policy.json';

function parse(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) {
      args._.push(token);
      continue;
    }
    const key = token.slice(2);
    if (key === 'json' || key === 'dry-run' || key === 'help') {
      args[key] = true;
      continue;
    }
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) fail(`缺少参数值：--${key}`);
    args[key] = value;
    i += 1;
  }
  return args;
}

function fail(message, code = 1) {
  console.error(message);
  process.exit(code);
}

function loadPolicy(root) {
  const file = path.join(root, POLICY_REL);
  if (!fs.existsSync(file)) fail(`缺少策略文件：${POLICY_REL}`);
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    fail(`策略 JSON 解析失败：${POLICY_REL}：${error.message}`);
  }
}

function git(root, args) {
  const result = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return { ok: result.status === 0, out: result.stdout || '' };
}

function trackedFiles(root) {
  const result = git(root, ['ls-files', '-z']);
  if (!result.ok) fail('无法读取 git 跟踪文件清单（需要在 Git 仓库内运行）');
  return result.out.split('\0').filter(Boolean);
}

function globToRegExp(glob) {
  const escaped = glob
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]');
  return new RegExp(`^${escaped}$`);
}

function fileSize(file) {
  try {
    const stat = fs.lstatSync(file);
    return stat.isFile() && !stat.isSymbolicLink() ? stat.size : 0;
  } catch {
    return 0;
  }
}

function walkFiles(dir, base) {
  const list = [];
  if (!fs.existsSync(dir)) return list;
  const stat = fs.lstatSync(dir);
  if (stat.isSymbolicLink()) return list;
  if (stat.isFile()) {
    list.push({ rel: base, bytes: stat.size });
    return list;
  }
  if (!stat.isDirectory()) return list;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const rel = `${base.replace(/\/+$/, '')}/${entry.name}`;
    list.push(...walkFiles(full, rel));
  }
  return list;
}

function cmdCheck(root, policy, args) {
  const files = trackedFiles(root);
  const tracked = policy.tracked || {};
  const allow = (policy.largeFileAllowlist || []).map(globToRegExp);
  let totalBytes = 0;
  const large = [];
  const failures = [];
  for (const rel of files) {
    const bytes = fileSize(path.join(root, rel));
    totalBytes += bytes;
    if (bytes >= (tracked.largeFileBytes || 1048576)) large.push({ path: rel, bytes });
    if (bytes >= (tracked.hardMaxFileBytes || 10485760) && !allow.some((re) => re.test(rel))) {
      failures.push(`大文件超过硬上限：${rel}（${bytes} B ≥ ${tracked.hardMaxFileBytes} B，且不在 largeFileAllowlist）`);
    }
  }
  if (files.length > tracked.maxFiles) failures.push(`tracked 文件数超阈值：${files.length} > ${tracked.maxFiles}`);
  if (totalBytes > tracked.maxBytes) failures.push(`tracked 总字节超阈值：${totalBytes} > ${tracked.maxBytes}`);
  if (large.length > tracked.maxLargeFiles) failures.push(`大文件数超阈值：${large.length} > ${tracked.maxLargeFiles}`);
  for (const rel of policy.ignoreHygiene || []) {
    const ignored = git(root, ['check-ignore', '-q', rel]);
    if (!ignored.ok) failures.push(`忽略卫生缺失：${rel} 未被 .gitignore 或 .git/info/exclude 覆盖`);
  }
  const report = {
    command: 'check',
    ok: failures.length === 0,
    trackedFiles: files.length,
    trackedBytes: totalBytes,
    thresholds: {
      maxFiles: tracked.maxFiles,
      maxBytes: tracked.maxBytes,
      maxLargeFiles: tracked.maxLargeFiles,
      largeFileBytes: tracked.largeFileBytes,
      hardMaxFileBytes: tracked.hardMaxFileBytes,
    },
    largeFiles: large.sort((a, b) => b.bytes - a.bytes || a.path.localeCompare(b.path, 'en')),
    ignoreHygiene: (policy.ignoreHygiene || []).length,
    failures,
  };
  if (args.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`repo-health check: ${report.ok ? 'PASS' : 'FAILED'}`);
    console.log(`tracked: ${report.trackedFiles}/${tracked.maxFiles} 文件，${(totalBytes / 1048576).toFixed(1)}/${(tracked.maxBytes / 1048576).toFixed(1)} MB；≥1MB 大文件 ${large.length}/${tracked.maxLargeFiles}`);
    for (const item of report.largeFiles.slice(0, 10)) console.log(`- 大文件 ${(item.bytes / 1048576).toFixed(2)} MB  ${item.path}`);
    for (const failure of failures) console.error(`- ${failure}`);
  }
  return report.ok ? 0 : 1;
}

function cmdPrune(root, policy, args) {
  if (!args['dry-run']) {
    console.error('repo-health prune 仅支持 --dry-run（本版不提供删除能力）');
    return 1;
  }
  const trackedSet = new Set(trackedFiles(root));
  const neverReclaim = policy.neverReclaim || [];
  const allowlist = policy.localCache?.reclaimableAllowlist || [];
  const hasNever = (rel) => neverReclaim.some((prefix) => rel === prefix.replace(/\/+$/, '') || rel.startsWith(prefix.endsWith('/') ? prefix : `${prefix}/`));
  const reclaimable = [];
  const skippedTracked = [];
  for (const pattern of allowlist) {
    const targets = pattern.endsWith('/')
      ? [{ fsPath: path.join(root, pattern.replace(/\/+$/, '')), relBase: pattern.replace(/\/+$/, '') }]
      : fs.readdirSync(root, { withFileTypes: true })
        .map((entry) => entry.name)
        .filter((name) => globToRegExp(pattern).test(name))
        .map((name) => ({ fsPath: path.join(root, name), relBase: name }));
    for (const target of targets) {
      for (const file of walkFiles(target.fsPath, target.relBase)) {
        if (hasNever(file.rel)) continue;
        if (trackedSet.has(file.rel)) {
          skippedTracked.push(file.rel);
          continue;
        }
        reclaimable.push({ path: file.rel, bytes: file.bytes });
      }
    }
  }
  const neededReview = [];
  for (const pattern of policy.localCache?.needsReview || []) {
    const relBase = pattern.replace(/\/+$/, '');
    const files = walkFiles(path.join(root, relBase), relBase);
    if (files.length) neededReview.push({ pattern, files: files.length, bytes: files.reduce((sum, item) => sum + item.bytes, 0) });
  }
  reclaimable.sort((a, b) => a.path.localeCompare(b.path, 'en'));
  const totalBytes = reclaimable.reduce((sum, item) => sum + item.bytes, 0);
  const report = {
    command: 'prune',
    dryRun: true,
    deleted: 0,
    paths: allowlist,
    files: reclaimable.length,
    bytes: totalBytes,
    reclaimable: reclaimable.slice(0, 100),
    skippedTracked: skippedTracked.slice(0, 20),
    needsReview: neededReview,
  };
  if (args.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`repo-health prune --dry-run: 可回收 ${report.files} 个文件，${(totalBytes / 1048576).toFixed(1)} MB（未删除任何文件）`);
    for (const item of reclaimable.slice(0, 12)) console.log(`- ${item.path} (${item.bytes} B)`);
    for (const item of neededReview) console.log(`- 需人工确认：${item.pattern}（${item.files} 文件，${(item.bytes / 1048576).toFixed(1)} MB，不计入可回收）`);
  }
  return 0;
}

const args = parse(process.argv.slice(2));
const root = path.resolve(args.root || DEFAULT_ROOT);
const command = args._[0] || (args.help ? 'help' : '');
let exitCode = 0;
if (command === 'check' || command === 'prune') {
  const policy = loadPolicy(root);
  exitCode = command === 'check' ? cmdCheck(root, policy, args) : cmdPrune(root, policy, args);
} else {
  console.log('用法: node scripts/repo-health-check.mjs check [--json] [--root <dir>] | prune --dry-run [--json] [--root <dir>]');
  exitCode = command === 'help' ? 0 : 1;
}
process.exitCode = exitCode;
