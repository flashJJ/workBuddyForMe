#!/usr/bin/env node
/**
 * VRMA 关节/几何分析 CLI：加载 VRM + VRMA，在 normalized humanoid 世界坐标上逐帧采样并输出报告。
 *
 * 默认 report-only：warning 不阻断（退出码 0）；结构/加载错误退出 1；缺参数/文件不存在退出 2；
 * --strict 时 warning 也退出 1。不自动修复动作、不替代 Electron 真机动态评审。
 *
 * 用法：
 *   node scripts/motion/analyze-vrma-joints.mjs --vrm <file.vrm> --vrma <file.vrma> \
 *     [--vrm1 <file.vrm>] [--json <out.json>] [--markdown <out.md>] [--sample-fps 30] [--strict]
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadJointLimits } from './joint-limits-lib.mjs';
import { inspectVrmaBuffer, parseGlb } from './inspect-vrma.mjs';
import { loadVrmModel, loadVrmaClip } from './analysis/vrm-headless.mjs';
import { sampleClipMetrics } from './analysis/pose-metrics.mjs';
import { buildAnalysisReport, formatMarkdownSummary, sha256Buffer } from './analysis/report-model.mjs';
import { buildGeometricFindings, buildExpectationFindings, buildSemanticFindings, buildCoverageFindings, buildStructureFindings, makeFinding } from './analysis/rules.mjs';

export const USAGE =
  '用法: node scripts/motion/analyze-vrma-joints.mjs --vrm <file.vrm> --vrma <file.vrma> ' +
  '[--vrm1 <file.vrm>] [--json <out.json>] [--markdown <out.md>] [--sample-fps 30] [--strict]';

export function parseArgs(argv = []) {
  const out = {
    vrm: null,
    vrm1: null,
    vrma: null,
    json: null,
    markdown: null,
    sampleFps: 30,
    strict: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--help' || token === '-h') {
      out.help = true;
      continue;
    }
    if (token === '--strict') {
      out.strict = true;
      continue;
    }
    if (!token.startsWith('--')) throw new Error(`未知参数：${token}`);
    const key = token.slice(2);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) throw new Error(`缺少参数值：--${key}`);
    i += 1;
    if (key === 'vrm') out.vrm = value;
    else if (key === 'vrm1') out.vrm1 = value;
    else if (key === 'vrma') out.vrma = value;
    else if (key === 'json') out.json = value;
    else if (key === 'markdown') out.markdown = value;
    else if (key === 'sample-fps') out.sampleFps = Number(value);
    else throw new Error(`未知参数：--${key}`);
  }
  if (!out.help) {
    if (!out.vrm) throw new Error('缺少必填参数 --vrm');
    if (!out.vrma) throw new Error('缺少必填参数 --vrma');
    if (!Number.isFinite(out.sampleFps) || out.sampleFps <= 0) {
      throw new Error(`--sample-fps 必须是正数：${out.sampleFps}`);
    }
  }
  return out;
}

/** 读取 VRMA asset.extras 中的 expectations/semantic；外部素材无字段或 GLB 损坏时返回空值。 */
function readExtras(vrmaBuffer) {
  try {
    const { json } = parseGlb(vrmaBuffer);
    const extras = json?.asset?.extras ?? {};
    return {
      expectations: Array.isArray(extras.expectations) ? extras.expectations : [],
      semantic: extras.semantic && typeof extras.semantic === 'object' ? extras.semantic : null,
    };
  } catch {
    return { expectations: [], semantic: null };
  }
}

function ensureFile(file, label) {
  if (!fs.existsSync(file)) throw new Error(`${label} 文件不存在：${file}`);
}

function writeOutput(file, content) {
  const target = path.resolve(file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content, 'utf8');
}

/** 分析单个 VRM + VRMA，返回 schema v0.1 报告；不抛加载错误，转为 error finding。 */
export async function analyzeVrmaJoints({
  vrmFile,
  vrmaFile,
  rig = null,
  sampleFps = 30,
  groundY = 0,
  catalog,
  generatedAt,
} = {}) {
  if (!vrmFile) throw new Error('analyzeVrmaJoints 需要 vrmFile');
  if (!vrmaFile) throw new Error('analyzeVrmaJoints 需要 vrmaFile');
  const resolvedCatalog = catalog ?? loadJointLimits();
  const vrmBuffer = fs.readFileSync(vrmFile);
  const vrmaBuffer = fs.readFileSync(vrmaFile);
  const vrmSha256 = sha256Buffer(vrmBuffer);
  const vrmaSha256 = sha256Buffer(vrmaBuffer);
  const inspectReport = inspectVrmaBuffer(vrmaBuffer, { file: path.basename(vrmaFile) });
  const { expectations, semantic } = readExtras(vrmaBuffer);
  const findings = [...buildStructureFindings(inspectReport)];

  let samples = [];
  let durationSec = inspectReport.animations?.[0]?.duration ?? 0;
  let resolvedRig = rig ?? 'unknown';

  try {
    const loaded = await loadVrmModel(vrmFile, rig ? { rig } : {});
    resolvedRig = loaded.rig;
    const { clip } = await loadVrmaClip(vrmaBuffer, loaded.vrm);
    const sampleResult = await sampleClipMetrics({
      vrm: loaded.vrm,
      clip,
      scene: loaded.scene,
      sampleFps,
      groundY,
    });
    samples = sampleResult.samples;
    durationSec = sampleResult.durationSec;
    findings.push(...buildCoverageFindings(sampleResult, resolvedRig));
    findings.push(...buildGeometricFindings({ samples, catalog: resolvedCatalog }));
    findings.push(...buildExpectationFindings({ samples, expectations }));
    findings.push(...buildSemanticFindings({ samples, semantic }));
  } catch (error) {
    findings.push(
      makeFinding({
        ruleId: 'vrm-or-vrma-load',
        severity: 'error',
        confidence: 'high',
        message: `加载/采样失败：${error.message}`,
        evidence: { error: error.message },
      }),
    );
  }

  return buildAnalysisReport({
    vrm: { file: path.basename(vrmFile), rig: resolvedRig, sha256: vrmSha256 },
    vrma: {
      file: path.basename(vrmaFile),
      sha256: vrmaSha256,
      bytes: vrmaBuffer.length,
      durationSec,
      sampleFps: Number(sampleFps) || 30,
    },
    samples,
    findings,
    generatedAt,
  });
}

/** CLI 入口逻辑（可测试）：返回退出码，不直接 process.exit。 */
export async function runCli(argv = process.argv.slice(2)) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    console.error(`${error.message}\n${USAGE}`);
    return 2;
  }
  if (args.help) {
    console.log(USAGE);
    return 0;
  }
  try {
    ensureFile(args.vrm, 'VRM');
    ensureFile(args.vrma, 'VRMA');
    if (args.vrm1) ensureFile(args.vrm1, 'VRM1');
  } catch (error) {
    console.error(`${error.message}\n${USAGE}`);
    return 2;
  }

  const reports = [];
  for (const vrmFile of [args.vrm, ...(args.vrm1 ? [args.vrm1] : [])]) {
    reports.push(await analyzeVrmaJoints({ vrmFile, vrmaFile: args.vrma, sampleFps: args.sampleFps }));
  }
  const output = reports.length === 1 ? reports[0] : reports;
  if (args.json) writeOutput(args.json, `${JSON.stringify(output, null, 2)}\n`);
  if (args.markdown) writeOutput(args.markdown, `${formatMarkdownSummary(output)}\n`);
  if (!args.json) console.log(formatMarkdownSummary(output));

  const hasErrors = reports.some((report) => report.summary.errors > 0);
  const hasWarnings = reports.some((report) => report.summary.warnings > 0);
  if (hasErrors) return 1;
  if (args.strict && hasWarnings) return 1;
  return 0;
}

async function main() {
  process.exitCode = await runCli(process.argv.slice(2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
