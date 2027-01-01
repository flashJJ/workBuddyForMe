#!/usr/bin/env node
/**
 * v7.70 ENG-08：文档事实源漂移门禁。
 *
 * 校验 README / docs/development.md 与仓库事实一致：
 * 1) README 当前版本 = package.json version，且链接的 docs/roadmap/v<version>-release-notes.md 存在；
 * 2) README 含当前版本验证证据（v<version> 验证证据），Node 版本与 .nvmrc / engines 下限一致；
 * 3) docs/development.md 远程分工事实（origin/tencent=工蜂私有、gitea=NAS 私有镜像、github=公开、publish-github.ps1）；
 * 4) 所有 .github/workflows/*.yml 文件名与 job 名均在 docs/development.md 登记；
 * 5) README「测试与质量」中的 pnpm 命令均存在于 package.json scripts；verify:local 说明与脚本链一致；
 * 6) 支持矩阵章节存在（Node 22 未在 CI 实测、macOS 未在 CI 验证）。
 * 7) README「技术栈」版本与 package.json 对齐：root（Node/pnpm/Turborepo）、
 *    web（Next.js/React/TypeScript/Tailwind CSS）、desktop（Electron/electron-builder/
 *    electron-updater/@nut-tree-fork/nut-js）；公开副本同样校验（README 属公开资料）。
 * 8) workflow 步骤级校验（REQUIRED_WORKFLOW_STEPS）：CI/nightly/release/visual 的关键
 *    步骤命令与 action 不得被删除/降级（如 pnpm check、test:integration、test:e2e:smoke、
 *    mutation ratchet、release-reconcile、`--publish never`、compat-matrix 的 setup-node 等）。
 *
 * 公开副本（GitHub 重放只保留 docs/roadmap，无 docs/development.md）只校验 README 事实
 * （版本/发行说明/证据/Node/测试命令）；依赖 docs/development.md 的 3)~6) 跳过并注明。
 *
 * 用法：
 *   node scripts/check-docs-facts.mjs
 *   node scripts/check-docs-facts.mjs --self-test
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isPublicMirror } from './public-mirror.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** 解析 workflow 的 jobs 名称（顶层 jobs: 之下、缩进 2 的键） */
export function parseWorkflowJobs(yaml) {
  const lines = yaml.split(/\r?\n/);
  const jobsIndex = lines.findIndex((line) => /^jobs:\s*$/.test(line));
  if (jobsIndex < 0) return [];
  const jobs = [];
  for (let i = jobsIndex + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^\S/.test(line) && !line.startsWith('#')) break;
    const match = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(line);
    if (match) jobs.push(match[1]);
  }
  return jobs;
}

/** 按顶层 jobs: 下缩进 2 的键切分 job 块（块内允许空行、注释与缩进内容） */
export function parseWorkflowJobBlocks(yaml) {
  const lines = yaml.split(/\r?\n/);
  const jobsIndex = lines.findIndex((line) => /^jobs:\s*$/.test(line));
  if (jobsIndex < 0) return {};
  const blocks = {};
  let current = null;
  let buffer = [];
  for (let i = jobsIndex + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^\S/.test(line) && !line.startsWith('#')) break;
    const jobMatch = /^  ([A-Za-z0-9_-]+):\s*$/.exec(line);
    if (jobMatch) {
      if (current) blocks[current] = buffer.join('\n');
      current = jobMatch[1];
      buffer = [];
      continue;
    }
    if (current) buffer.push(line);
  }
  if (current) blocks[current] = buffer.join('\n');
  return blocks;
}

/** 解析 job 块内的步骤：提取 name、run（含 `run: |` 块）与 uses，供步骤级事实校验 */
export function parseWorkflowSteps(jobBlock) {
  const lines = jobBlock.split(/\r?\n/);
  const steps = [];
  let k = 0;
  while (k < lines.length) {
    const start = /^      - name: (.+)$/.exec(lines[k]);
    if (!start) {
      k += 1;
      continue;
    }
    const step = { name: start[1].trim(), run: '', uses: '' };
    steps.push(step);
    k += 1;
    while (k < lines.length && !/^      - /.test(lines[k])) {
      const line = lines[k];
      const usesMatch = /^        uses: (.+)$/.exec(line);
      if (usesMatch) step.uses = usesMatch[1].trim();
      const runMatch = /^        run: (.*)$/.exec(line);
      if (runMatch) {
        const rest = runMatch[1].trim();
        if (rest === '|' || rest === '>') {
          k += 1;
          const parts = [];
          while (k < lines.length && (/^          /.test(lines[k]) || lines[k].trim() === '')) {
            parts.push(lines[k].trim());
            k += 1;
          }
          step.run = parts.join('\n');
          continue;
        }
        step.run = rest;
      }
      k += 1;
    }
  }
  return steps;
}

/**
 * ENG-08 workflow 步骤级事实：这些命令/动作必须仍出现在对应 job 的步骤里
 * （与 docs/development.md「CI 工作流」描述和发版/安全约束对应；防止步骤被误删/改名/降级）。
 */
export const REQUIRED_WORKFLOW_STEPS = {
  'ci.yml': {
    'quality-and-tests': [
      'pnpm audit:prod',
      'pnpm check',
      'node scripts/review-reminders.mjs',
      'pnpm eval:rag',
      'pnpm test:eval',
      'pnpm test:scripts',
      'pnpm selftest',
      'pnpm test:integration',
      'pnpm build:web',
      'pnpm check:exports',
      'pnpm test:e2e:smoke',
      'node scripts/e2e/report-quality.mjs --scope smoke',
      'pnpm test:e2e:visual',
      'pnpm eval:acceptance',
      'pnpm eval:tools',
      'pnpm eval:agent:server',
    ],
    'unit-tests': ['node node_modules/electron/install.js', 'pnpm test:unit --concurrency=2'],
    'replay-compare': ['pnpm build:web', 'pnpm eval:replay --compare=last'],
    'compat-matrix': [
      'actions/setup-node@v4',
      'pnpm install --frozen-lockfile --prefer-offline',
      'pnpm check',
      'pnpm --filter @wbfm/shared exec vitest run',
    ],
  },
  'nightly.yml': {
    'acceptance-nightly': [
      'pnpm build:web',
      'node scripts/acceptance/run.mjs',
      'pnpm eval:tools',
      'pnpm eval:replay',
      'pnpm test:e2e:visual',
    ],
    'web-e2e-nightly': [
      'pnpm test:e2e',
      'node scripts/e2e/report-quality.mjs --scope full',
      'node scripts/e2e/flaky-trend.mjs',
    ],
    'mutation-nightly': [
      'pnpm mutate:reliability',
      'node scripts/mutation-summary.mjs',
      'pnpm check:mutation-ratchet',
    ],
  },
  'release.yml': {
    preflight: ['ci.yml'],
    windows: [
      'pnpm audit:prod',
      'pnpm sync-version:check',
      'pnpm check',
      'pnpm test:unit --concurrency=2',
      'pnpm selftest',
      'pnpm build:web',
      'pnpm check:exports',
      'pnpm --filter @wbfm/desktop build',
      'node apps/desktop/scripts/prepare-server.mjs',
      'pnpm exec electron-builder --win --x64 --publish never',
      'node scripts/release-sbom.mjs',
      'node scripts/release-manifest.mjs',
      'gh release upload',
      'node scripts/release-reconcile.mjs',
    ],
  },
  'visual.yml': {
    visual: ['pnpm test:e2e:visual', 'actions/upload-artifact@v4'],
  },
};

/** 校验 workflow 关键步骤命令是否存在（需求表可注入，便于自测） */
export function findWorkflowStepErrors(workflows, requirements = REQUIRED_WORKFLOW_STEPS) {
  const errors = [];
  for (const [fileName, jobRequirements] of Object.entries(requirements)) {
    const yaml = workflows[fileName];
    if (!yaml) {
      errors.push(`workflow 步骤校验缺少工作流文件：${fileName}`);
      continue;
    }
    const blocks = parseWorkflowJobBlocks(yaml);
    for (const [job, commands] of Object.entries(jobRequirements)) {
      const block = blocks[job];
      if (block === undefined) {
        errors.push(`workflow ${fileName} 缺少 job：${job}（步骤级校验）`);
        continue;
      }
      const steps = parseWorkflowSteps(block);
      if (steps.length === 0) {
        errors.push(`workflow ${fileName} 的 job ${job} 未解析到步骤（步骤级校验）`);
        continue;
      }
      const corpus = steps.map((step) => `${step.run}\n${step.uses}`).join('\n');
      for (const command of commands) {
        if (!corpus.includes(command)) {
          errors.push(`workflow ${fileName} 的 job ${job} 缺少必需步骤命令/动作：${command}`);
        }
      }
    }
  }
  return errors;
}

/** 提取 README「测试与质量」代码块中的 pnpm 脚本名 */
export function extractReadmeTestCommands(markdown) {
  const section = markdown.split(/^## 测试与质量\s*$/m)[1];
  if (!section) return [];
  const block = /```[a-z]*\r?\n([\s\S]*?)```/.exec(section)?.[1] ?? '';
  return [...block.matchAll(/^\s*pnpm\s+([A-Za-z0-9:_-]+)/gm)].map((match) => match[1]);
}

const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const versionCore = (spec) =>
  String(spec ?? '')
    .trim()
    .replace(/^[\^~>=<\s]+/, '')
    .replace(/\(.*$/, '');
const versionMajorMinor = (spec) => {
  const match = /^(\d+)\.(\d+)/.exec(versionCore(spec));
  return match ? `${match[1]}.${match[2]}` : '';
};

function stackHasVersion(stack, name, version) {
  if (!version) return false;
  const escaped = escapeRegExp(name);
  const pattern = new RegExp(
    '(?:`' + escaped + '`|' + escaped + ')\\s+' + escapeRegExp(version) + '(?![0-9.])',
  );
  return pattern.test(stack);
}

/** 提取 README「技术栈」章节正文（到下一个二级标题或文末） */
export function extractReadmeTechStack(markdown) {
  const section = markdown.split(/^## 技术栈\s*$/m)[1];
  if (!section) return '';
  return section.split(/^## /m)[0] ?? '';
}

/** v7.70 ENG-08：README 技术栈版本与 package.json 对齐（root / web / desktop） */
export function techStackVersionErrors({ readme, pkg, webPkg, desktopPkg, nvmrc }) {
  const stack = extractReadmeTechStack(readme);
  if (!stack) return ['README 缺少「技术栈」章节'];
  const errors = [];
  const pmVersion = String(pkg?.packageManager ?? '').replace(/^[^@]*@/, '');
  const checks = [
    ['Node.js', String(nvmrc ?? '').trim()],
    ['pnpm', versionMajorMinor(pmVersion)],
    ['Turborepo', versionMajorMinor(pkg?.devDependencies?.turbo)],
    ['Next.js', versionCore(webPkg?.dependencies?.next)],
    ['React', versionCore(webPkg?.dependencies?.react)],
    ['TypeScript', versionMajorMinor(webPkg?.devDependencies?.typescript ?? pkg?.devDependencies?.typescript)],
    ['Tailwind CSS', versionMajorMinor(webPkg?.devDependencies?.tailwindcss ?? pkg?.devDependencies?.tailwindcss)],
    ['Electron', versionCore(desktopPkg?.devDependencies?.electron ?? desktopPkg?.dependencies?.electron)],
    ['electron-builder', versionCore(desktopPkg?.devDependencies?.['electron-builder'] ?? desktopPkg?.dependencies?.['electron-builder'])],
    ['electron-updater', versionCore(desktopPkg?.dependencies?.['electron-updater'] ?? desktopPkg?.devDependencies?.['electron-updater'])],
    ['@nut-tree-fork/nut-js', versionCore(desktopPkg?.dependencies?.['@nut-tree-fork/nut-js'] ?? desktopPkg?.devDependencies?.['@nut-tree-fork/nut-js'])],
  ];
  for (const [label, expected] of checks) {
    if (!expected) {
      errors.push(`无法从 package.json 读取技术栈版本：${label}`);
      continue;
    }
    if (!stackHasVersion(stack, label, expected)) {
      errors.push(`README 技术栈 ${label} 版本未对齐 package.json（应写 ${expected}）`);
    }
  }
  const minNode = /(?:>=|≥)\s*([0-9][0-9.]*)/.exec(pkg?.engines?.node ?? '')?.[1];
  if (minNode && !stack.includes(`≥ ${minNode}`)) {
    errors.push(`README 技术栈未写明 engines 声明的 Node 下限（≥ ${minNode}）`);
  }
  return errors;
}

export function findDocsFactsErrors({
  readme,
  development,
  pkg,
  webPkg,
  desktopPkg,
  nvmrc,
  workflows,
  releaseNotesExists,
  publicMirror = false,
}) {
  const errors = [];
  const version = pkg.version;
  const nodeMajor = String(nvmrc).trim();
  const minNode = /(?:>=|≥)\s*([0-9][0-9.]*)/.exec(pkg.engines?.node ?? '')?.[1];

  // 1) README 版本 / 发行说明 / 证据
  if (!readme.includes(`当前版本：**v${version}**`)) {
    errors.push(`README 当前版本未与 package.json（v${version}）同步`);
  }
  if (!readme.includes(`docs/roadmap/v${version}-release-notes.md`)) {
    errors.push(`README 未链接当前版本发行说明 docs/roadmap/v${version}-release-notes.md`);
  }
  if (!releaseNotesExists) {
    errors.push(`缺少当前版本发行说明 docs/roadmap/v${version}-release-notes.md`);
  }
  if (!readme.includes(`v${version} 验证证据`)) {
    errors.push(`README 缺少当前版本验证证据（v${version} 验证证据）`);
  }

  // 2) Node 版本事实
  if (!readme.includes(`Node.js ${nodeMajor}`)) {
    errors.push(`README 运行时 Node 版本未同步 .nvmrc（Node.js ${nodeMajor}）`);
  }
  if (minNode && !readme.includes(`≥ ${minNode}`)) {
    errors.push(`README 未写明 engines 声明的 Node 下限（≥ ${minNode}）`);
  }
  // 2.1) README 技术栈版本与 package.json 对齐（ENG-08）
  if (webPkg && desktopPkg) {
    errors.push(...techStackVersionErrors({ readme, pkg, webPkg, desktopPkg, nvmrc }));
  } else {
    errors.push('docs-facts 缺少 web/desktop package.json（无法校验 README 技术栈版本）');
  }
  if (!publicMirror && (!development.includes('.nvmrc') || !development.includes(`Node ${nodeMajor}`))) {
    errors.push(`docs/development.md 未同步 .nvmrc 的 Node 版本（Node ${nodeMajor}）`);
  }

  // 3) 远程分工事实（origin 不得再写成 GitHub）
  if (!publicMirror) {
    const remoteFacts = [
      '`origin` 与 `tencent` 均指向工蜂私有仓库',
      '`gitea`（NAS）是完整私有镜像',
      '`github` 才是 GitHub 公开仓库',
      '禁止直接 `git push github`',
      'scripts/publish-github.ps1',
    ];
    for (const fact of remoteFacts) {
      if (!development.includes(fact)) errors.push(`docs/development.md 缺少远程分工事实：${fact}`);
    }
    if (/origin[^\n]{0,14}(?:GitHub|公开仓库)/.test(development)) {
      errors.push('docs/development.md 仍把 origin 描述为 GitHub/公开仓库（应为 github 远程）');
    }
  }

  // 4) workflow 文件与 job 覆盖
  const workflowEntries = Object.entries(workflows);
  if (workflowEntries.length === 0) errors.push('未发现 .github/workflows/*.yml');
  for (const [name, yaml] of workflowEntries) {
    if (!publicMirror && !development.includes(`.github/workflows/${name}`)) {
      errors.push(`docs/development.md 未说明工作流 .github/workflows/${name}`);
    }
    const jobs = parseWorkflowJobs(yaml);
    if (jobs.length === 0) errors.push(`工作流 ${name} 未解析到 jobs`);
    for (const job of jobs) {
      if (!publicMirror && !development.includes(`\`${job}\``)) {
        errors.push(`docs/development.md 未登记工作流 ${name} 的 job：${job}`);
      }
    }
  }

  // 5) README 测试命令与 package.json scripts
  const commands = extractReadmeTestCommands(readme);
  if (commands.length === 0) errors.push('README「测试与质量」未解析到 pnpm 命令');
  for (const script of commands) {
    if (!pkg.scripts?.[script]) errors.push(`README 测试命令 pnpm ${script} 在 package.json 中不存在`);
  }
  const verifyChain = pkg.scripts?.['verify:local'] ?? '';
  const verifyLine = development
    .split(/\r?\n/)
    .filter((line) => line.includes('`pnpm verify:local`'))
    .join('\n');
  if (verifyChain && !publicMirror) {
    const chainScripts = [...verifyChain.matchAll(/pnpm\s+([A-Za-z0-9:_-]+)/g)].map((match) => match[1]);
    for (const script of chainScripts) {
      if (!verifyLine.includes(`\`pnpm ${script}\``)) {
        errors.push(`docs/development.md 的 verify:local 说明未包含脚本链项：pnpm ${script}`);
      }
    }
    if (!verifyLine) errors.push('docs/development.md 缺少 pnpm verify:local 说明');
  }

  // 6) 支持矩阵事实（2027-01-02 起 Node 22 与 macOS 已纳入 compat-matrix CI）
  if (!publicMirror) {
    if (!development.includes('支持矩阵与已验证环境')) {
      errors.push('docs/development.md 缺少「支持矩阵与已验证环境」章节');
    }
    if (!development.includes('Node 22 已纳入 CI')) {
      errors.push('docs/development.md 支持矩阵缺少「Node 22 已纳入 CI」事实');
    }
    if (!development.includes('macOS 已纳入 CI')) {
      errors.push('docs/development.md 支持矩阵缺少「macOS 已纳入 CI」事实');
    }
  }
  // 6.1) README 环境事实：Node 22 / macOS 的兼容矩阵入口
  if (!readme.includes('compat-matrix')) {
    errors.push('README 环境要求未说明 Node 22 / macOS 的兼容矩阵（compat-matrix）');
  }
  return errors;
}

function selfTest() {
  const check = (condition, message) => {
    if (!condition) throw new Error(`docs-facts 自测失败：${message}`);
  };
  const pkg = {
    version: '7.70.0',
    engines: { node: '>=22.13' },
    packageManager: 'pnpm@11.24.0',
    devDependencies: { turbo: '^2.5.0', typescript: '^5.9.0' },
    scripts: {
      check: 'x',
      'test:unit': 'x',
      'test:scripts': 'x',
      'verify:local': 'pnpm check && pnpm test:unit && pnpm build:web',
    },
  };
  const nvmrc = '24\n';
  const webPkg = {
    dependencies: { next: '^15.5.29', react: '^19.3.1' },
    devDependencies: { typescript: '^5.9.0', tailwindcss: '^3.4.13' },
  };
  const desktopPkg = {
    dependencies: { 'electron-updater': '^6.8.11', '@nut-tree-fork/nut-js': '4.2.6' },
    devDependencies: { electron: '45.0.0', 'electron-builder': '^26.18.0' },
  };
  const workflows = {
    'ci.yml': 'name: CI\njobs:\n  build:\n    runs-on: ubuntu-latest\n',
    'release.yml': 'name: Release\njobs:\n  preflight:\n    runs-on: ubuntu-latest\n  windows:\n    runs-on: windows-latest\n',
  };
  const readme = [
    '> 当前版本：**v7.70.0**（2026-12-30）',
    '详见 [v7.70.0 发行说明](docs/roadmap/v7.70.0-release-notes.md)。',
    'Node.js 24（`.nvmrc`；root `engines` 要求 ≥ 22.13）。',
    '兼容矩阵：ci.yml 的 compat-matrix 覆盖 Node 22 与 macOS。',
    'v7.70.0 验证证据（2027-01-01）：pnpm check 通过。',
    '## 技术栈',
    '| 运行时 | Node.js 24（`.nvmrc`；root `engines` ≥ 22.13）· pnpm 11.24 · Turborepo 2.5 |',
    '| Web | Next.js 15.5.29 · React 19.3.1 · TypeScript 5.9 · Tailwind CSS 3.4 |',
    '| 桌面 | Electron 45.0.0 · electron-builder 26.18.0 · electron-updater 6.8.11 · `@nut-tree-fork/nut-js` 4.2.6 |',
    '## 测试与质量',
    '```powershell',
    'pnpm check                # 全量门禁',
    'pnpm test:unit            # 单测',
    '```',
  ].join('\n');
  const development = [
    '- **远程分工（事实源）**：`origin` 与 `tencent` 均指向工蜂私有仓库（同一地址）；`gitea`（NAS）是完整私有镜像；`github` 才是 GitHub 公开仓库。',
    '- **日常推送**：**禁止直接 `git push github`**；公开副本由 `scripts/publish-github.ps1` 更新。',
    '四个工作流均以 `.nvmrc`（Node 24）为准。',
    '- `.github/workflows/ci.yml`：`build`。',
    '- `.github/workflows/release.yml`：`preflight`、`windows`。',
    '### 支持矩阵与已验证环境',
    '| Node | 24 | root `engines` ≥ 22.13；Node 22 已纳入 CI（compat-matrix，ubuntu-latest） |',
    '| macOS | macOS 已纳入 CI（compat-matrix，macos-latest） | 仅静态门禁与共享包单测，不承诺桌面端 |',
    '1. `pnpm verify:local`（等价于 `pnpm check` + `pnpm test:unit` + `pnpm build:web`）。',
  ].join('\n');
  const base = { readme, development, pkg, webPkg, desktopPkg, nvmrc, workflows, releaseNotesExists: true };
  check(findDocsFactsErrors(base).length === 0, `正常样例应通过，实际：${JSON.stringify(findDocsFactsErrors(base))}`);

  check(
    findDocsFactsErrors({ ...base, readme: readme.replace('**v7.70.0**', '**v7.69.0**') }).some((e) => e.includes('当前版本')),
    '应检出 README 版本漂移',
  );
  check(
    findDocsFactsErrors({ ...base, readme: readme.replace('v7.70.0 验证证据', 'v6.16.0 发布验证') }).some((e) =>
      e.includes('验证证据'),
    ),
    '应检出 README 证据过期',
  );
  check(
    findDocsFactsErrors({ ...base, readme: readme.replaceAll('Node.js 24', 'Node.js 20') }).some((e) => e.includes('.nvmrc')),
    '应检出 README Node 版本漂移',
  );
  check(
    findDocsFactsErrors({
      ...base,
      readme: readme.replace('Next.js 15.5.29', 'Next.js 15.5.28'),
    }).some((e) => e.includes('Next.js') && e.includes('技术栈')),
    '应检出 README 技术栈 Next.js 版本漂移',
  );
  check(
    findDocsFactsErrors({
      ...base,
      readme: readme.replace('Electron 45.0.0', 'Electron 44.0.0'),
    }).some((e) => e.includes('Electron') && e.includes('技术栈')),
    '应检出 README 技术栈 Electron 版本漂移',
  );
  check(
    findDocsFactsErrors({
      ...base,
      readme: readme.replace(/## 技术栈[\s\S]*?(?=## 测试与质量)/, ''),
    }).some((e) => e.includes('技术栈')),
    '应检出 README 缺少技术栈章节',
  );
  check(
    findDocsFactsErrors({
      ...base,
      development: development.replace('`origin` 与 `tencent` 均指向工蜂私有仓库', '`origin`（GitHub）是公开仓库'),
    }).some((e) => e.includes('远程分工事实') || e.includes('仍把 origin')),
    '应检出远程分工漂移',
  );
  check(
    findDocsFactsErrors({
      ...base,
      workflows: { ...workflows, 'ci.yml': 'name: CI\njobs:\n  build:\n  new-job:\n' },
    }).some((e) => e.includes('new-job')),
    '应检出文档未登记的 workflow job',
  );
  check(
    findDocsFactsErrors({
      ...base,
      readme: readme.replace('pnpm test:unit', 'pnpm test:nope'),
    }).some((e) => e.includes('test:nope')),
    '应检出 README 命令不存在',
  );
  check(
    findDocsFactsErrors({ ...base, releaseNotesExists: false }).some((e) => e.includes('发行说明')),
    '应检出缺少发行说明文件',
  );
  check(
    findDocsFactsErrors({
      ...base,
      development: development.replace('`pnpm check` + `pnpm test:unit` + `pnpm build:web`', '`pnpm check`'),
    }).some((e) => e.includes('verify:local')),
    '应检出 verify:local 说明与脚本链不一致',
  );
  check(
    findDocsFactsErrors({
      ...base,
      development: development.replace('Node 22 已纳入 CI', 'Node 22 未在 CI 矩阵实测'),
    }).some((e) => e.includes('Node 22')),
    '应检出 Node 22 CI 事实漂移',
  );
  check(
    findDocsFactsErrors({
      ...base,
      development: development.replace('macOS 已纳入 CI', 'macOS 未在 CI 验证'),
    }).some((e) => e.includes('macOS')),
    '应检出 macOS CI 事实漂移',
  );
  check(
    findDocsFactsErrors({ ...base, readme: readme.replace('compat-matrix', '未声明矩阵') }).some((e) =>
      e.includes('compat-matrix'),
    ),
    '应检出 README 缺少兼容矩阵说明',
  );
  // workflow 步骤级事实（注入小型需求表，独立于真实工作流）
  const stepRequirements = {
    'ci.yml': {
      'quality-and-tests': ['pnpm check', 'pnpm test:integration'],
      'compat-matrix': ['actions/setup-node@v4', 'pnpm check'],
    },
  };
  const stepYaml = [
    'name: CI',
    'jobs:',
    '  quality-and-tests:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    '      - name: 质量门禁',
    '        run: pnpm check',
    '      - name: API 集成测试',
    '        run: pnpm test:integration',
    '  compat-matrix:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    '      - name: 安装 Node',
    '        uses: actions/setup-node@v4',
    '      - name: 兼容静态门禁',
    '        run: |',
    '          node -v',
    '          pnpm check',
    '',
  ].join('\n');
  const stepWorkflows = { 'ci.yml': stepYaml };
  check(
    findWorkflowStepErrors(stepWorkflows, stepRequirements).length === 0,
    `步骤级正常样例应通过，实际：${JSON.stringify(findWorkflowStepErrors(stepWorkflows, stepRequirements))}`,
  );
  check(
    findWorkflowStepErrors(
      { 'ci.yml': stepYaml.replace('        run: pnpm test:integration', '        run: pnpm test:other') },
      stepRequirements,
    ).some((e) => e.includes('pnpm test:integration')),
    '应检出缺失步骤命令',
  );
  check(
    findWorkflowStepErrors(
      { 'ci.yml': stepYaml.replace('  compat-matrix:', '  other-job:') },
      stepRequirements,
    ).some((e) => e.includes('compat-matrix')),
    '应检出缺失 job（步骤级）',
  );
  check(
    findWorkflowStepErrors({}, stepRequirements).some((e) => e.includes('ci.yml')),
    '应检出缺失工作流文件（步骤级）',
  );
  // 公开副本（无 docs/development.md）只校验 README 事实；仍需检出 README 侧漂移
  const publicBase = { ...base, development: '', publicMirror: true };
  check(
    findDocsFactsErrors(publicBase).length === 0,
    `公开副本仅校验 README 事实应通过，实际：${JSON.stringify(findDocsFactsErrors(publicBase))}`,
  );
  check(
    findDocsFactsErrors({ ...publicBase, readme: readme.replace('**v7.70.0**', '**v7.69.0**') }).some((e) =>
      e.includes('当前版本'),
    ),
    '公开副本仍应检出 README 版本漂移',
  );
  check(
    findDocsFactsErrors({ ...publicBase, readme: readme.replace('pnpm test:unit', 'pnpm test:nope') }).some((e) =>
      e.includes('test:nope'),
    ),
    '公开副本仍应检出 README 命令不存在',
  );
  check(
    findDocsFactsErrors({
      ...publicBase,
      readme: readme.replace('React 19.3.1', 'React 19.2.0'),
    }).some((e) => e.includes('React') && e.includes('技术栈')),
    '公开副本仍应检出 README 技术栈版本漂移',
  );
  console.log('docs-facts 自测通过（版本/Node/技术栈版本/远端事实/workflow job 与关键步骤/命令存在性/支持矩阵/公开副本降级）');
}

function main() {
  if (process.argv.includes('--self-test')) {
    selfTest();
    return;
  }
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  const publicMirror = isPublicMirror(ROOT);
  const developmentPath = path.join(ROOT, 'docs', 'development.md');
  const development =
    !publicMirror || fs.existsSync(developmentPath) ? fs.readFileSync(developmentPath, 'utf8') : '';
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const webPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'apps', 'web', 'package.json'), 'utf8'));
  const desktopPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'apps', 'desktop', 'package.json'), 'utf8'));
  const nvmrc = fs.readFileSync(path.join(ROOT, '.nvmrc'), 'utf8');
  const workflowsDir = path.join(ROOT, '.github', 'workflows');
  const workflows = {};
  for (const name of fs.readdirSync(workflowsDir).filter((file) => /\.ya?ml$/.test(file)).sort()) {
    workflows[name] = fs.readFileSync(path.join(workflowsDir, name), 'utf8');
  }
  const releaseNotesExists = fs.existsSync(path.join(ROOT, 'docs', 'roadmap', `v${pkg.version}-release-notes.md`));
  const errors = [
    ...findDocsFactsErrors({
      readme,
      development,
      pkg,
      webPkg,
      desktopPkg,
      nvmrc,
      workflows,
      releaseNotesExists,
      publicMirror,
    }),
    ...findWorkflowStepErrors(workflows),
  ];
  if (errors.length > 0) {
    console.error('docs-facts 门禁失败（ENG-08）：文档事实与仓库不一致');
    for (const error of errors) console.error(`  - ${error}`);
    console.error('处理：同步 README / docs/development.md（版本、Node、远程分工、CI workflow job、测试命令、支持矩阵）。');
    process.exit(1);
  }
  const jobCount = Object.values(workflows).reduce((sum, yaml) => sum + parseWorkflowJobs(yaml).length, 0);
  const scope = publicMirror
    ? `公开副本仅校验 README 事实（无 docs/development.md）`
    : `远端分工事实 / ${Object.keys(workflows).length} 个 workflow、${jobCount} 个 job 已登记 / 关键步骤已校验 / 支持矩阵已声明`;
  console.log(
    `docs-facts check: PASS（README v${pkg.version} / Node ${String(nvmrc).trim()} / ` +
      `README 测试命令均存在 / 技术栈版本已对齐 package.json / ${scope}）`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
