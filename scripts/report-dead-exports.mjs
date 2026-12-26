#!/usr/bin/env node
/**
 * v7.36 P1-1 预置：死代码只读报告（疑似未用导出扫描）。
 *
 * 定位：**只读启发式报告**，不修改任何源码、不自动删除、不新增 devDependency。
 * 供人工评审 Top 10 使用；删除前仍须按 P1-1 验收补齐引用清零证据。
 *
 * 口径（详见 docs/roadmap/scheduled/v7.35-26-code-redundancy-and-structure-cleanup.md §9）：
 * - 定义面：apps/ 与 packages/ 下 src/ 里的手写 .ts/.tsx（跳过 .d.ts、测试与生成物目录）；
 * - 导出面：export function/class/const/let/var/enum/interface/type/abstract/async 与解构导出；
 *   `export * from`、`export { x } from`、`export type { x } from` 视为转发，不作为新定义；
 * - 引用面：全仓文本（源码/测试/脚本/文档/配置）按标识符 token 计数；
 *   纯转发语句（export { ... } [from '...']）在计数前剔除，避免只有 barrel 转发就误判「被使用」；
 *   生成的报告类文档（docs/plan/<版本>/dead-exports-*.md、--out 目标、--exclude 指定文件）不计入引用面，避免自引用；
 * - 分类：
 *   zero-ref  外部零引用（定义文件之外无任何 token 命中；starReexported 仅标记被 `export *` 转发）
 *   self-only 只在定义文件内部出现（疑似应收起 export 关键字，而不是删除实现）
 *   test-only 仅测试文件引用（审视是否只是测试夹具）
 * - 已知边界：这是文本启发式，不解析类型/动态反射/字符串拼接调用；注释与文档中的同名 token 也会算引用（偏保守）。
 *   疑似结果必须人工复核后再决定是否删除。
 *
 * 用法：
 *   pnpm report:dead-exports
 *   node scripts/report-dead-exports.mjs --out test-results/dead-exports-report.md
 *   node scripts/report-dead-exports.mjs --json
 *   node scripts/report-dead-exports.mjs --exclude docs/notes/mentions.md
 *   node scripts/report-dead-exports.mjs --root <dir> --top 20
 * 退出码：正常 0（报告型脚本，不阻断）。
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = join(SCRIPT_DIR, '..');

const IGNORED_DIRS = new Set([
  'node_modules', 'dist', '.next', '.next-e2e', '.next-perf', 'out', 'coverage', 'release',
  '.turbo', 'test-results', 'playwright-report', 'builds', '.git', '.trae', '.agent-memory',
]);
const SOURCE_EXTS = new Set(['.ts', '.tsx']);
const TEXT_EXTS = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json', '.md', '.mdx', '.yaml', '.yml', '.ps1', '.sh',
]);
const SKIP_CORPUS_FILES = new Set([
  'pnpm-lock.yaml', 'package-lock.json', 'docs/knowledge/index.json', 'docs/knowledge/map.md',
]);
/** 报告类文档会列出符号名，计入引用面会形成自引用；默认跳过 docs/plan/<版本>/dead-exports-*.md */
const GENERATED_REPORT_DOC_RE = /^docs\/plan\/[^/]+\/dead-exports-[^/]+\.md$/;

const DEFINITION_PATTERNS = [
  {
    kind: 'value',
    regex: /^[ \t]*export[ \t]+(?:declare[ \t]+)?(?:async[ \t]+)?(?:abstract[ \t]+)?(?:function|class|const|let|var|enum)[ \t]+([A-Za-z_$][\w$]*)/gm,
  },
  {
    kind: 'type',
    regex: /^[ \t]*export[ \t]+(?:declare[ \t]+)?(?:interface|type)[ \t]+([A-Za-z_$][\w$]*)\b/gm,
  },
  {
    kind: 'value',
    regex: /^[ \t]*export[ \t]+(?:const|let|var)[ \t]+[\{\[]([^}\]]+)[\}\]]/gm,
    destructured: true,
  },
];
const STAR_REEXPORT_RE = /^[ \t]*export[ \t]+\*[ \t]+from[ \t]+['"]([^'"]+)['"]/gm;
const NAMED_REEXPORT_RE = /^[ \t]*export[ \t]+(?:type[ \t]+)?\{[^}]*\}[ \t]+from[ \t]+['"]([^'"]+)['"]/gm;
const FORWARD_ONLY_LINE_RE = /^[ \t]*export[ \t]+(?:type[ \t]+)?\{[^}]*\}[ \t]*(?:from[ \t]+['"][^'"]+['"])?[ \t]*;?[ \t]*$/gm;

function toPosix(value) {
  return value.split(sep).join('/');
}

function readNormalized(file) {
  return readFileSync(file, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
}

function walkFiles(root, dir, acc, filter) {
  if (!existsSync(dir)) return acc;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (IGNORED_DIRS.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(root, full, acc, filter);
      continue;
    }
    const rel = toPosix(relative(root, full));
    if (filter(rel)) acc.push({ abs: full, rel });
  }
  return acc;
}

function isTestPath(rel) {
  return /\.(test|spec)\.[cm]?[jt]sx?$/.test(rel) || /(^|\/)(__tests__|tests)\//.test(rel);
}

function isGeneratedDeclaration(rel) {
  return rel.endsWith('.d.ts');
}

function isProdSource(rel) {
  return /^(apps|packages)\/[^/]+\/src\//.test(rel);
}

/** 解析相对 import 说明符到仓库内文件（仅用于 `export *` 反向标记） */
function resolveRelativeFile(root, fromRel, spec) {
  if (!spec.startsWith('.')) return null;
  const base = resolve(root, dirname(fromRel), spec);
  for (const candidate of [`${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return toPosix(relative(root, candidate));
  }
  return null;
}

function extractExports(rel, content) {
  const lineOf = (index) => content.slice(0, index).split('\n').length;
  const entries = [];
  for (const pattern of DEFINITION_PATTERNS) {
    pattern.regex.lastIndex = 0;
    for (const match of content.matchAll(pattern.regex)) {
      if (pattern.destructured) {
        for (const part of match[1].split(',')) {
          const cleaned = part.trim().replace(/=.*$/, '').replace(/\s+as\s+.*$/, '').trim();
          const nameMatch = cleaned.match(/^([A-Za-z_$][\w$]*)$/);
          if (nameMatch) entries.push({ name: nameMatch[1], kind: pattern.kind, file: rel, line: lineOf(match.index ?? 0) });
        }
      } else {
        entries.push({ name: match[1], kind: pattern.kind, file: rel, line: lineOf(match.index ?? 0) });
      }
    }
  }
  return entries;
}

function extractForwardTargets(root, rel, content) {
  const targets = [];
  STAR_REEXPORT_RE.lastIndex = 0;
  const star = [];
  for (const match of content.matchAll(STAR_REEXPORT_RE)) {
    const target = resolveRelativeFile(root, rel, match[1]);
    if (target) star.push(target);
  }
  NAMED_REEXPORT_RE.lastIndex = 0;
  for (const match of content.matchAll(NAMED_REEXPORT_RE)) {
    const target = resolveRelativeFile(root, rel, match[1]);
    if (target) targets.push(target);
  }
  return { star, named: targets };
}

function stripForwardLines(content) {
  FORWARD_ONLY_LINE_RE.lastIndex = 0;
  return content.replace(FORWARD_ONLY_LINE_RE, '');
}

function categorize(rel) {
  if (isTestPath(rel)) return 'test';
  if (/^(apps|packages)\/[^/]+\/src\//.test(rel)) return 'production';
  return 'auxiliary';
}

function parseArgs(argv) {
  const options = { root: DEFAULT_ROOT, out: null, json: false, top: 30, exclude: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--root') options.root = resolve(process.cwd(), argv[++i]);
    else if (arg === '--out') options.out = resolve(process.cwd(), argv[++i]);
    else if (arg === '--exclude') options.exclude.push(argv[++i] ?? '');
    else if (arg === '--json') options.json = true;
    else if (arg === '--top') options.top = Math.max(0, Number.parseInt(argv[++i] ?? '', 10) || 0);
    else if (arg === '--help' || arg === '-h') options.help = true;
    else throw new Error(`未知参数：${arg}`);
  }
  return options;
}

function buildReport(root, { top = 30, exclude = [] } = {}) {
  const excluded = new Set(exclude.map(toPosix));
  const prodFiles = walkFiles(root, root, [], (rel) => {
    return isProdSource(rel) && SOURCE_EXTS.has(rel.slice(rel.lastIndexOf('.')))
      && !isTestPath(rel) && !isGeneratedDeclaration(rel);
  });
  const allFiles = walkFiles(root, root, [], (rel) => {
    if (SKIP_CORPUS_FILES.has(rel)) return false;
    if (GENERATED_REPORT_DOC_RE.test(rel) || excluded.has(rel)) return false;
    const ext = rel.includes('.') ? rel.slice(rel.lastIndexOf('.')) : '';
    return TEXT_EXTS.has(ext);
  });

  const definitions = [];
  const starReexportedFiles = new Set();
  const forwardTargets = new Set();
  for (const file of prodFiles) {
    const content = readNormalized(file.abs);
    definitions.push(...extractExports(file.rel, content));
    const forward = extractForwardTargets(root, file.rel, content);
    for (const target of forward.star) starReexportedFiles.add(target);
    for (const target of forward.named) forwardTargets.add(target);
  }
  // 所有文本文件里的 export * 转发（含 index barrel）都标记
  for (const file of allFiles) {
    if (!SOURCE_EXTS.has(file.rel.slice(file.rel.lastIndexOf('.')))) continue;
    const content = readNormalized(file.abs);
    STAR_REEXPORT_RE.lastIndex = 0;
    for (const match of content.matchAll(STAR_REEXPORT_RE)) {
      const target = resolveRelativeFile(root, file.rel, match[1]);
      if (target) starReexportedFiles.add(target);
    }
  }

  const byName = new Map();
  for (const entry of definitions) {
    if (!byName.has(entry.name)) byName.set(entry.name, []);
    byName.get(entry.name).push(entry);
  }
  const names = new Set(byName.keys());
  const stats = new Map();
  for (const name of names) stats.set(name, { self: 0, production: 0, test: 0, auxiliary: 0, files: new Set() });

  const TOKEN_RE = /[$A-Za-z_][\w$]*/g;
  for (const file of allFiles) {
    const content = readNormalized(file.abs);
    const stripped = SOURCE_EXTS.has(file.rel.slice(file.rel.lastIndexOf('.'))) ? stripForwardLines(content) : content;
    if (!/[$A-Za-z_]/.test(stripped)) continue;
    const hits = new Map();
    TOKEN_RE.lastIndex = 0;
    for (const match of stripped.matchAll(TOKEN_RE)) {
      const token = match[0];
      if (!names.has(token)) continue;
      hits.set(token, (hits.get(token) ?? 0) + 1);
    }
    if (hits.size === 0) continue;
    const category = categorize(file.rel);
    for (const [name, count] of hits) {
      const defs = byName.get(name);
      const stat = stats.get(name);
      if (defs.some((def) => def.file === file.rel)) {
        stat.self += count;
      } else {
        stat[category] += count;
        stat.files.add(file.rel);
      }
    }
  }

  const suspects = { zeroRef: [], selfOnly: [], testOnly: [] };
  let referenced = 0;
  for (const entry of definitions) {
    const stat = stats.get(entry.name);
    const external = stat.production + stat.test + stat.auxiliary;
    const internalUse = Math.max(0, stat.self - 1);
    const base = {
      name: entry.name,
      kind: entry.kind,
      file: entry.file,
      line: entry.line,
      starReexported: starReexportedFiles.has(entry.file),
      namedForwarded: forwardTargets.has(entry.file),
      internalUse: internalUse > 0,
      refs: { production: stat.production, test: stat.test, auxiliary: stat.auxiliary },
    };
    if (external === 0) {
      if (internalUse > 0) suspects.selfOnly.push(base);
      else suspects.zeroRef.push(base);
    } else if (stat.production === 0 && stat.auxiliary === 0 && stat.test > 0) {
      suspects.testOnly.push(base);
    } else {
      referenced += 1;
    }
  }
  const sortSuspects = (list) => list.sort((a, b) => a.file.localeCompare(b.file) || a.name.localeCompare(b.name));
  sortSuspects(suspects.zeroRef);
  sortSuspects(suspects.selfOnly);
  sortSuspects(suspects.testOnly);
  return {
    generatedAt: new Date().toISOString(),
    root,
    summary: {
      prodFiles: prodFiles.length,
      corpusFiles: allFiles.length,
      exportedSymbols: definitions.length,
      referenced,
      zeroRef: suspects.zeroRef.length,
      selfOnly: suspects.selfOnly.length,
      testOnly: suspects.testOnly.length,
      zeroRefViaStar: suspects.zeroRef.filter((item) => item.starReexported).length,
    },
    top,
    suspects,
  };
}

function renderMarkdown(report) {
  const { summary, suspects, top } = report;
  const lines = [];
  lines.push('# 死代码只读报告（疑似未用导出）');
  lines.push('');
  lines.push('> 由 `scripts/report-dead-exports.mjs` 生成；**只读启发式报告，不自动删除**。');
  lines.push('> 复跑：`pnpm report:dead-exports`（写文件：`node scripts/report-dead-exports.mjs --out <路径>`）。');
  lines.push('> 口径与边界见脚本头注释与 `docs/roadmap/scheduled/v7.35-26-code-redundancy-and-structure-cleanup.md` §9；结果需人工复核，删除前须补齐引用清零证据。');
  lines.push('');
  lines.push('## 摘要');
  lines.push('');
  lines.push('| 指标 | 数值 |');
  lines.push('|---|---|');
  lines.push(`| 扫描生产源码文件 | ${summary.prodFiles} |`);
  lines.push(`| 扫描文本文件（引用面） | ${summary.corpusFiles} |`);
  lines.push(`| 导出符号总数 | ${summary.exportedSymbols} |`);
  lines.push(`| 有外部引用 | ${summary.referenced} |`);
  lines.push(`| **zero-ref（外部零引用）** | **${summary.zeroRef}**（其中被 \`export *\` 转发 ${summary.zeroRefViaStar}） |`);
  lines.push(`| self-only（仅定义文件内部使用） | ${summary.selfOnly} |`);
  lines.push(`| test-only（仅测试引用） | ${summary.testOnly} |`);
  lines.push('');
  lines.push('## 口径说明');
  lines.push('');
  lines.push('- 纯转发语句（`export { x } from ...`）不计引用；`export * from ...` 不产生新定义，只在 zero-ref 条目上标注 `star`。');
  lines.push('- 注释/文档/脚本/配置里的同名 token 均计为引用（偏保守），因此 zero-ref 项可优先复核，但仍须确认动态调用与字符串读取。');
  lines.push('- 未覆盖 `.d.ts` 声明文件与测试文件里的导出定义。');
  lines.push('');

  const sections = [
    ['zero-ref（疑似未用导出，优先人工复核 Top 10）', suspects.zeroRef],
    ['self-only（只在定义文件内使用，候选：收起 export 关键字）', suspects.selfOnly],
    ['test-only（仅测试引用，审视是否测试夹具）', suspects.testOnly],
  ];
  for (const [title, list] of sections) {
    lines.push(`## ${title}（${list.length}）`);
    lines.push('');
    if (list.length === 0) {
      lines.push('（无）');
      lines.push('');
      continue;
    }
    const shown = top > 0 ? list.slice(0, top) : list;
    lines.push('| 符号 | 类型 | 位置 | 标记 |');
    lines.push('|---|---|---|---|');
    for (const item of shown) {
      const marks = [];
      if (item.starReexported) marks.push('star 转发');
      if (item.namedForwarded) marks.push('具名转发');
      if (item.internalUse) marks.push('文件内另有使用');
      if (item.refs.test > 0) marks.push(`测试引用 ${item.refs.test}`);
      lines.push(`| \`${item.name}\` | ${item.kind} | \`${item.file}:${item.line}\` | ${marks.join('；') || '—'} |`);
    }
    if (shown.length < list.length) {
      lines.push('');
      lines.push(`> 仅展示前 ${shown.length} / ${list.length} 条；用 \`--top 0\` 或 \`--json\` 查看全部。`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(String(error.message ?? error));
    process.exit(2);
  }
  if (options.help) {
    console.log(`用法：
  node scripts/report-dead-exports.mjs [--root <dir>] [--out <md文件>] [--json] [--top <N>] [--exclude <文件>]

  --root     仓库根（默认脚本上级目录，用于测试夹具）
  --out      写出 Markdown 报告到指定路径（同时仍打印摘要）
  --json     向 stdout 输出 JSON（适合二次处理）
  --top      每节展示条数（默认 30；0=全部）
  --exclude  额外排除出引用面的仓库相对路径（可重复）

默认跳过 docs/plan/*/dead-exports-*.md 与 --out 目标，避免报告文档自引用。`);
    return;
  }
  const exclude = new Set();
  for (const item of options.exclude) {
    const rel = toPosix(relative(options.root, resolve(options.root, item)));
    if (rel && !rel.startsWith('..')) exclude.add(rel);
  }
  if (options.out) {
    const rel = toPosix(relative(options.root, options.out));
    if (rel && !rel.startsWith('..')) exclude.add(rel);
  }
  const report = buildReport(options.root, { top: options.top, exclude: [...exclude] });
  if (options.out) {
    const markdown = renderMarkdown(report);
    mkdirSync(dirname(options.out), { recursive: true });
    writeFileSync(options.out, `${markdown}\n`, 'utf8');
  }
  if (options.json) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  const { summary } = report;
  console.log(
    `死代码只读报告：生产源码 ${summary.prodFiles} 文件，导出 ${summary.exportedSymbols} 个符号；` +
      `zero-ref ${summary.zeroRef}（star 转发 ${summary.zeroRefViaStar}）、self-only ${summary.selfOnly}、` +
      `test-only ${summary.testOnly}、有外部引用 ${summary.referenced}。`,
  );
  console.log('（只读报告，不自动删除；结果需人工复核）');
  if (options.out) console.log(`Markdown 报告已写入：${toPosix(relative(process.cwd(), options.out))}`);
  else console.log('提示：加 --out <文件> 写出完整 Markdown，或 --json 输出结构化结果。');
  for (const item of report.suspects.zeroRef.slice(0, Math.min(10, options.top || 10))) {
    console.log(`  zero-ref  ${item.kind.padEnd(4)} ${item.file}:${item.line}  ${item.name}${item.starReexported ? '（star 转发）' : ''}`);
  }
}

main();
