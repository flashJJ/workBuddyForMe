#!/usr/bin/env node
/**
 * 构建期开关门禁：禁止用 `NEXT_PUBLIC_*` 控制产品功能。
 *
 * 背景：正式构建不注入环境变量，`NEXT_PUBLIC_*` 会静默变成空串。历史上两次因此
 * 让功能在安装包内失效（桌宠右键动作、每日 AI 剧场），而设置页入口仍然可见。
 *
 * 规则：
 * - 源码里引用 `process.env.NEXT_PUBLIC_*` 必须在下方 ALLOWED 白名单内；
 * - 白名单只接受「构建元信息 / 调试覆盖层 / 调试面板」三类，且必须写理由；
 * - 新增产品开关请改运行时设置或服务端心跳，不要加构建期变量。
 *
 * 用法：
 *   pnpm check:env-flags
 *   node scripts/check-env-flags.mjs
 *
 * 退出码：0 = 通过；1 = 发现未登记引用。
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** 允许存在的构建期开关：只准调试/元信息，禁止承载产品功能 */
const ALLOWED = {
  NEXT_PUBLIC_APP_VERSION: '构建元信息：侧边栏版本号，next.config 构建期必注入',
  NEXT_PUBLIC_WBFM_MOTION_PREVIEW: '调试覆盖层：动作预览面板，生产不渲染且无 UI 入口',
  NEXT_PUBLIC_WBFM_PET_SCRIPT:
    '调试开关：只控制普通交互触发与调试面板；剧本生成/播放已改为运行时启用',
};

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
  'resources',
]);
const SOURCE_RE = /\.(ts|tsx|mjs|cjs|js)$/;
const ENV_RE = /process\.env\.(NEXT_PUBLIC_[A-Z0-9_]+)/g;

function scanRoots() {
  const roots = ['apps/web/src', 'apps/desktop/src'];
  const packagesDir = join(ROOT, 'packages');
  for (const entry of readdirSync(packagesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const src = join(packagesDir, entry.name, 'src');
    if (existsSync(src)) roots.push(relative(ROOT, src));
  }
  return roots;
}

function walk(dir, files) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, files);
    else if (SOURCE_RE.test(entry.name) && !entry.name.includes('.test.')) files.push(full);
  }
}

function main() {
  const files = [];
  for (const root of scanRoots()) walk(join(ROOT, root), files);

  const violations = [];
  const hits = new Map();
  for (const file of files) {
    const content = readFileSync(file, 'utf8');
    for (const match of content.matchAll(ENV_RE)) {
      const name = match[1];
      const line = content.slice(0, match.index).split('\n').length;
      hits.set(name, (hits.get(name) ?? 0) + 1);
      if (!ALLOWED[name]) violations.push({ name, file: relative(ROOT, file), line });
    }
  }

  console.log(`构建期开关扫描：${files.length} 个源码文件`);
  for (const name of [...hits.keys()].sort()) {
    const reason = ALLOWED[name];
    console.log(`  ${reason ? '✓' : '✗'} ${name}（${hits.get(name)} 处）${reason ? `：${reason}` : ''}`);
  }

  if (violations.length > 0) {
    console.error('\n发现未登记的构建期开关：');
    for (const item of violations) {
      console.error(`  ${item.file}:${item.line}  ${item.name}`);
    }
    console.error(
      '\n处理：产品功能不要用 NEXT_PUBLIC_* 控制（正式构建不设环境变量会静默失效）。' +
        '\n改用运行时设置或服务端心跳；确属调试/元信息，请在 scripts/check-env-flags.mjs 的 ALLOWED 里写明理由。',
    );
    process.exit(1);
  }

  console.log('构建期开关门禁通过：未新增产品级 NEXT_PUBLIC_* 开关');
}

main();
