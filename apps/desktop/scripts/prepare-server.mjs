// 打包前归集 Next standalone 产物到 resources/server
// 结构：resources/server/apps/web/server.js（与 standalone 内部相对路径一致）
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(here, '..');
const repoRoot = path.resolve(desktopDir, '..', '..');
const webDir = path.join(repoRoot, 'apps', 'web');
const standaloneDir = path.join(webDir, '.next', 'standalone');
const serverEntry = path.join(standaloneDir, 'apps', 'web', 'server.js');
const target = path.join(desktopDir, 'resources', 'server');

if (!fs.existsSync(serverEntry)) {
  console.error('未找到 standalone 产物，请先执行 pnpm --filter @wbfm/web build');
  process.exit(1);
}

fs.rmSync(target, { recursive: true, force: true });
fs.mkdirSync(path.dirname(target), { recursive: true });

// 归集缺件汇总：旧版缺包只 warn，安装后功能静默不可用；v2.22.2 起统一在末尾硬失败。
// 白名单里的包都在 web 的生产依赖树内，本机装不出来说明 lockfile/构建链已异常。
const missing = [];

console.log(`复制 standalone → ${path.relative(repoRoot, target)}`);
fs.cpSync(standaloneDir, target, { recursive: true });

// v2.11 M5：Next 15 standalone 在特定构建序列下会把 .next/cache（webpack 缓存，
// 可达 1.6GB）与本地测试产物一并复制进产物目录，导致安装包膨胀 6 倍。
// 运行时不需要这些文件（server.js 只依赖 .next/server 与 required-server-files.json）。
const PRUNE_DIRS = [
  'apps/web/.next/cache',
  'apps/web/coverage',
  'apps/web/playwright-report',
  'apps/web/test-results',
  'apps/web/.turbo',
  // v6.2：Next standalone 在本机构建序列下会把整个 apps/web 镜像进产物，
  // 源模型（assets-src 150MB+）、源码、构建脚本与本地临时产物都不属于运行时，
  // 不裁撤会让安装包膨胀并越过 300MB 预算。
  'apps/web/assets-src',
  'apps/web/src',
  'apps/web/scripts',
  'apps/web/.tmp',
];
for (const rel of PRUNE_DIRS) {
  const dir = path.join(target, rel);
  if (fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true, force: true });
    console.log(`已裁撤构建缓存/测试产物 → ${rel}`);
  }
}

// 本地 env 文件只服务开发/CI，绝不能进安装包：Next standalone 启动时会加载
// apps/web/.env.local，既泄露密钥，也会把本地链路追踪带到用户机器上。
const webRootInTarget = path.join(target, 'apps', 'web');
if (fs.existsSync(webRootInTarget)) {
  for (const name of fs.readdirSync(webRootInTarget)) {
    if (!name.startsWith('.env')) continue;
    fs.rmSync(path.join(webRootInTarget, name), { recursive: true, force: true });
    console.log(`已裁撤本地环境文件 → apps/web/${name}`);
  }
}

// v0.9：MCP stdio bin（由 apps/web scripts/build-mcp-server.mjs 产出；
// 外部 MCP 客户端 spawn 内置 node 运行它，复用同一份归集 node_modules 解决原生 ABI）
const mcpBinFrom = path.join(webDir, '.next', 'mcp-server');
const mcpBinTo = path.join(target, 'mcp-server');
const mcpBinFile = path.join(mcpBinFrom, 'mcp-server.cjs');
// 缺件必须硬失败：旧版只 warn，装出来的包 MCP stdio 承载静默不可用（v2.22.2 起拦截）
if (fs.existsSync(mcpBinFile)) {
  fs.cpSync(mcpBinFrom, mcpBinTo, { recursive: true });
  console.log('已归集 MCP stdio server → resources/server/mcp-server');
} else {
  missing.push(`MCP stdio server（${path.relative(repoRoot, mcpBinFile)}）`);
}

// v5.2 M3：沙箱宿主脚本（AppContainer 内由内置 Node 运行）
const sandboxHostFrom = path.join(repoRoot, 'packages', 'sandbox', 'src', 'host-entry.mjs');
const sandboxHostTo = path.join(target, 'sandbox', 'host.mjs');
if (fs.existsSync(sandboxHostFrom)) {
  fs.mkdirSync(path.dirname(sandboxHostTo), { recursive: true });
  fs.copyFileSync(sandboxHostFrom, sandboxHostTo);
  console.log('已归集沙箱宿主脚本 → resources/server/sandbox/host.mjs');
} else {
  missing.push(`沙箱宿主脚本（${path.relative(repoRoot, sandboxHostFrom)}）`);
}

// 内置真实 Node 运行时：Electron fork 默认用 Electron 内置 Node（ABI 125），
// 与归集进来的 node_modules（Node 24 / ABI 137 编译的 better-sqlite3）不匹配，
// dlopen 直接失败。托管服务改用与构建同版本的真实 Node 启动，ABI 天然一致。
const nodeBin = process.platform === 'win32' ? 'node.exe' : 'node';
const nodeDir = path.join(target, 'node');
fs.mkdirSync(nodeDir, { recursive: true });
const nodeTarget = path.join(nodeDir, nodeBin);
fs.copyFileSync(process.execPath, nodeTarget);
if (process.platform !== 'win32') fs.chmodSync(nodeTarget, 0o755);
console.log(`已内置 Node 运行时 → ${path.relative(repoRoot, nodeTarget)}`);

// standalone 默认不含静态资源与 public，需手工补齐
const staticFrom = path.join(webDir, '.next', 'static');
const staticTo = path.join(target, 'apps', 'web', '.next', 'static');
if (fs.existsSync(staticFrom)) {
  fs.cpSync(staticFrom, staticTo, { recursive: true });
  console.log('已补齐 .next/static');
}

const publicFrom = path.join(webDir, 'public');
const publicTo = path.join(target, 'apps', 'web', 'public');
if (fs.existsSync(publicFrom)) {
  fs.cpSync(publicFrom, publicTo, { recursive: true });
  console.log('已补齐 public');
}

// v0.4 OCR 原生/wasm 依赖兜底归集：
// Next file-tracing 在 pnpm hoisted 布局下可能漏掉 @napi-rs/canvas 的 .node
// 或 tesseract.js 的 worker/wasm（trace 对 optionalDependencies 识别不完整）。
// standalone node_modules 里缺什么就从仓库根 node_modules 补什么。
const rootModules = path.join(repoRoot, 'node_modules');
const standaloneModules = path.join(target, 'node_modules');
const FALLBACK_PACKAGES = [
  '@napi-rs/canvas',
  '@napi-rs/canvas-win32-x64-msvc',
  'tesseract.js',
  'tesseract.js-core',
  'node-fetch',
  'bmp-js',
  'idb-keyval',
  'is-url',
  'wasm-feature-detect',
  'zlibjs',
  'regenerator-runtime',
  'opencollective-postinstall',
  // v1.0 本地语音：JS 绑定 + win-x64 原生平台包（.node + onnxruntime DLL）
  'sherpa-onnx-node',
  'sherpa-onnx-win-x64',
  // v1.2 真机装包验收：sqlite-vec 运行时按平台 require vec0.dll 所在的
  // 平台子包，tracing 只收了主包；缺它 health 即 500、宿主 30s 超时退出
  'sqlite-vec-windows-x64',
  // v5.2 M3：沙箱 FFI（AppContainer / Low IL），standalone trace 可能漏原生 .node
  'koffi',
];
for (const pkg of FALLBACK_PACKAGES) {
  const from = path.join(rootModules, pkg);
  const to = path.join(standaloneModules, pkg);
  if (!fs.existsSync(from)) {
    missing.push(`仓库根 node_modules 缺少 ${pkg}`);
  } else if (!fs.existsSync(to)) {
    fs.cpSync(from, to, { recursive: true });
    console.log(`已兜底归集 ${pkg}`);
  }
}

// pdfjs-dist：Next tracing 只收 pdf.mjs，Node fake worker 动态加载的
// legacy/build/pdf.worker.mjs 会漏掉；缺文件按单文件补（目录已存在不能整包复制）。
const pdfjsLegacyFrom = path.join(rootModules, 'pdfjs-dist', 'legacy', 'build');
const pdfjsLegacyTo = path.join(standaloneModules, 'pdfjs-dist', 'legacy', 'build');
for (const file of ['pdf.worker.mjs', 'pdf.worker.mjs.map']) {
  const from = path.join(pdfjsLegacyFrom, file);
  const to = path.join(pdfjsLegacyTo, file);
  if (!fs.existsSync(from)) {
    // .map 只是排障辅助，缺 worker 本体才阻塞
    if (!file.endsWith('.map')) missing.push(`仓库根 node_modules 缺少 pdfjs-dist/legacy/build/${file}`);
  } else if (!fs.existsSync(to)) {
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(from, to);
    console.log(`已兜底归集 pdfjs-dist/${file}`);
  }
}

if (missing.length > 0) {
  console.error('服务端资源归集缺件，安装包会静默缺失功能：');
  for (const item of missing) console.error(`  - ${item}`);
  process.exit(1);
}

console.log('服务端资源归集完成');
