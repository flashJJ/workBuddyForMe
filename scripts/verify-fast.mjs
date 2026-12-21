#!/usr/bin/env node
// L1 快速验证映射器（v7.18；不替代全量验证，不改 CI 必跑集合）。
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function parse(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) {
      args._.push(token);
      continue;
    }
    const key = token.slice(2);
    if (key === 'dry-run' || key === 'json' || key === 'help') {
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

function git(root, args) {
  const result = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });
  return { ok: result.status === 0, out: result.stdout || '' };
}

function globToRegExp(glob) {
  const escaped = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]');
  return new RegExp(`^${escaped}$`);
}

function changedPaths(root, base) {
  const diff = git(root, ['diff', '--name-only', base]);
  if (!diff.ok) fail(`无法读取 git 改动（--base ${base}）`);
  const untracked = git(root, ['ls-files', '--others', '--exclude-standard']);
  return [...new Set([...diff.out.split(/\r?\n/), ...untracked.out.split(/\r?\n/)].map((line) => line.trim()).filter(Boolean))]
    .filter((rel) => !rel.startsWith('.tmp/'))
    .sort((a, b) => a.localeCompare(b, 'en'));
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function packageStep(root, filter, script, kind = 'package') {
  return { id: `${kind}:${filter}:${script}`, kind, filter, script, args: [] };
}

function nodeStep(root, id, script, args = []) {
  return { id, kind: 'node', script, args };
}

function docSteps(root) {
  const steps = [];
  steps.push(nodeStep(root, 'check:ascii', 'scripts/check-ascii-width.mjs'));
  steps.push(nodeStep(root, 'check:knowledge', 'scripts/knowledge/knowledge-index.mjs', ['check']));
  steps.push(nodeStep(root, 'check:agent-context', 'scripts/check-agent-context.mjs'));
  return steps;
}

function packageDirSteps(root, rel) {
  const match = /^(packages|apps)\/([^/]+)\//.exec(rel);
  if (!match) return null;
  const dir = path.join(root, match[1], match[2]);
  const pkg = readJson(path.join(dir, 'package.json'));
  if (!pkg?.name) return null;
  const scripts = pkg.scripts || {};
  const steps = [];
  if (scripts.typecheck) steps.push(packageStep(root, pkg.name, 'typecheck'));
  if (scripts.test) steps.push(packageStep(root, pkg.name, 'test'));
  else if (scripts['test:unit']) steps.push(packageStep(root, pkg.name, 'test:unit'));
  return steps;
}

function rootScriptStep(root, script) {
  const pkg = readJson(path.join(root, 'package.json'));
  if (!pkg?.scripts?.[script]) return null;
  return { id: `pnpm-script:${script}`, kind: 'pnpm-script', script, args: [] };
}

function resolveAvailability(root, step) {
  if (step.kind === 'node') {
    const exists = fs.existsSync(path.join(root, step.script));
    return { ...step, available: exists, command: `node ${step.script}${step.args.length ? ` ${step.args.join(' ')}` : ''}`, ...(exists ? {} : { reason: 'gate_not_installed' }) };
  }
  if (step.kind === 'package') {
    return { ...step, available: true, command: `pnpm --filter ${step.filter} ${step.script}` };
  }
  if (step.kind === 'pnpm-script') {
    const pkg = readJson(path.join(root, 'package.json'));
    const exists = Boolean(pkg?.scripts?.[step.script]);
    return { ...step, available: exists, command: `pnpm run ${step.script}`, ...(exists ? {} : { reason: 'gate_not_installed' }) };
  }
  return { ...step, available: false, reason: 'unknown_kind' };
}

function runStep(root, step) {
  if (step.kind === 'node') {
    const result = spawnSync(process.execPath, [path.join(root, step.script), ...step.args], { cwd: root, stdio: 'inherit' });
    return result.status === null ? 1 : result.status;
  }
  const args = step.kind === 'package' ? ['--filter', step.filter, step.script] : ['run', step.script];
  const result = spawnSync('pnpm', args, { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });
  return result.status === null ? 1 : result.status;
}

function classify(rel) {
  if (/^(docs\/|blog\/|AGENTS\.md$|CLAUDE\.md$|\.windsurfrules$)/.test(rel)) return 'docs';
  if (/^(packages|apps)\/[^/]+\//.test(rel)) return 'package';
  if (/^scripts\//.test(rel)) return 'scripts';
  return 'unmapped';
}

function buildPlan(root, changed) {
  const matched = [];
  const unmapped = [];
  const stepsById = new Map();
  const addStep = (step, source) => {
    const resolved = resolveAvailability(root, step);
    if (!stepsById.has(resolved.id)) stepsById.set(resolved.id, { ...resolved, sources: [source] });
    else stepsById.get(resolved.id).sources.push(source);
  };
  for (const rel of changed) {
    const kind = classify(rel);
    if (kind === 'docs') {
      matched.push({ path: rel, rule: 'docs' });
      for (const step of docSteps(root)) addStep(step, rel);
    } else if (kind === 'package') {
      const packageSteps = packageDirSteps(root, rel);
      if (!packageSteps) {
        unmapped.push(rel);
        continue;
      }
      matched.push({ path: rel, rule: 'package' });
      for (const step of packageSteps) addStep(step, rel);
    } else if (kind === 'scripts') {
      const step = rootScriptStep(root, 'test:scripts');
      if (!step) {
        unmapped.push(rel);
        continue;
      }
      matched.push({ path: rel, rule: 'scripts' });
      addStep(step, rel);
    } else {
      unmapped.push(rel);
    }
  }
  const steps = [...stepsById.values()];
  return { matched, unmapped, steps };
}

const args = parse(process.argv.slice(2));
if (args.help) {
  console.log('用法: node scripts/verify-fast.mjs [--dry-run] [--json] [--base <ref>] [--only <glob>] [--root <dir>]');
  process.exit(0);
}
const root = path.resolve(args.root || DEFAULT_ROOT);
const base = args.base || 'HEAD';
let changed = changedPaths(root, base);
if (args.only) {
  const re = globToRegExp(args.only);
  changed = changed.filter((rel) => re.test(rel));
}
if (!changed.length) {
  const report = { changed: [], matched: [], unmapped: [], planned: [], skipped: [], executed: [], ok: true, exitCode: 0 };
  if (args.json) console.log(JSON.stringify(report, null, 2));
  else console.log('无需验证（无改动）');
  process.exit(0);
}
const plan = buildPlan(root, changed);
const planned = plan.steps.filter((step) => step.available);
const skipped = plan.steps.filter((step) => !step.available).map(({ id, reason, sources }) => ({ id, reason, sources }));
const report = {
  base,
  changed,
  matched: plan.matched,
  unmapped: plan.unmapped,
  planned: planned.map(({ id, command, sources }) => ({ id, command, sources })),
  skipped,
  executed: [],
  ok: true,
  exitCode: 0,
};
let exitCode = 0;
if (!args['dry-run']) {
  for (const step of planned) {
    const status = runStep(root, step);
    report.executed.push({ id: step.id, command: step.command, status });
    if (status !== 0) {
      exitCode = status;
      break;
    }
  }
}
if (exitCode === 0 && plan.unmapped.length) exitCode = 1;
report.exitCode = exitCode;
report.ok = exitCode === 0;
if (args.json) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(`verify-fast ${args['dry-run'] ? '（dry-run，仅计划）' : ''}: ${report.ok ? 'PASS' : 'FAILED'}（改动 ${changed.length}，计划 ${planned.length}，跳过 ${skipped.length}，未映射 ${plan.unmapped.length}）`);
  for (const step of planned) console.log(`- 计划：${step.command}`);
  for (const step of skipped) console.log(`- 跳过：${step.id}（${step.reason}）`);
  for (const item of plan.unmapped) console.log(`- UNMAPPED：${item}（按 L2 人工判断，不视为已覆盖）`);
  for (const item of report.executed) console.log(`- 执行：${item.command} -> ${item.status}`);
  console.log('提示：verify-fast 仅覆盖映射路径，不替代提交前 pnpm check 与全量验证。');
}
process.exitCode = exitCode;
