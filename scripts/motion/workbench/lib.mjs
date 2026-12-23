import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildVrmaFromMotion } from '../procedural-to-vrma.mjs';
import { toGlb } from '../bvh-to-vrma.mjs';
import { analyzeVrmaJoints } from '../analyze-vrma-joints.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HERE, '../../..');
export const SOURCE_DIRS = [
  { dir: path.join(REPO_ROOT, 'scripts/motion/sources/gesture'), sourceKind: 'source' },
  { dir: path.join(REPO_ROOT, 'scripts/motion/pilots'), sourceKind: 'pilot' },
];
export const MODELS = {
  vrm0: path.join(REPO_ROOT, 'apps/web/public/vrm/models/xuetuan.vrm'),
  vrm1: path.join(REPO_ROOT, 'apps/web/scripts/fixtures/vrm/VRM1_Constraint_Twist_Sample.vrm'),
};
const HIGHLIGHT_RULES = new Set([
  'semantic-met', 'semantic-unmet', 'expectation-met', 'expectation-unmet', 'expectation-ignored',
]);

function fail(message) {
  const error = new Error(`[motion-workbench] ${message}`);
  error.code = 'WORKBENCH_ERROR';
  throw error;
}

/** 扫描 sources/pilots 目录，自动发现可预览动作（新增 JSON 后刷新即可出现）。 */
export function discoverActions(options = {}) {
  const dirs = options.dirs ?? SOURCE_DIRS;
  const actions = [];
  for (const { dir, sourceKind } of dirs) {
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir).filter((entry) => entry.endsWith('.json')).sort()) {
      const filePath = path.join(dir, name);
      let raw;
      try {
        raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      } catch {
        continue;
      }
      if (!raw?.id || !raw?.tracks) continue;
      actions.push({
        id: raw.id,
        title: raw.title || raw.id,
        sourceKind,
        source: path.relative(REPO_ROOT, filePath).split(path.sep).join('/'),
        durationMs: Number.isFinite(raw.durationMs) ? raw.durationMs : 0,
        fps: Number.isFinite(raw.fps) ? raw.fps : 30,
        semanticIntent: raw.semantic?.intent ?? null,
        expressions: Object.keys(raw.expressions ?? {}),
        expectationsCount: Array.isArray(raw.expectations) ? raw.expectations.length : 0,
      });
    }
  }
  return actions.sort((a, b) => a.id.localeCompare(b.id));
}

export function findAction(actionId, options = {}) {
  const found = discoverActions(options).find((action) => action.id === actionId);
  if (!found) fail(`未知动作：${actionId}`);
  return found;
}

export function readActionSource(actionId, options = {}) {
  const action = findAction(actionId, options);
  const filePath = path.join(REPO_ROOT, action.source);
  return { action, filePath, raw: JSON.parse(fs.readFileSync(filePath, 'utf8')) };
}

/** 按源 JSON 动态烘焙 VRMA，返回 Buffer。 */
export function bakeActionVrma(actionId, options = {}) {
  const { action, filePath, raw } = readActionSource(actionId, options);
  const { json, bin } = buildVrmaFromMotion(raw);
  const buffer = toGlb(json, bin);
  const mtimeMs = fs.statSync(filePath).mtimeMs;
  return { action, buffer, mtimeMs };
}

/** 把分析报告压缩成工作台页面可读的摘要。 */
export function summarizeReport(report) {
  const expectations = { met: 0, unmet: 0, ignored: 0 };
  const semantic = { met: [], unmet: [], probes: [] };
  const highlights = [];
  for (const finding of report.findings ?? []) {
    if (finding.ruleId === 'expectation-met') expectations.met += 1;
    if (finding.ruleId === 'expectation-unmet') expectations.unmet += 1;
    if (finding.ruleId === 'expectation-ignored') expectations.ignored += 1;
    if (finding.ruleId === 'semantic-met' && !semantic.met.includes(finding.metricId)) semantic.met.push(finding.metricId);
    if (finding.ruleId === 'semantic-unmet' && !semantic.unmet.includes(finding.metricId)) semantic.unmet.push(finding.metricId);
    if (finding.ruleId === 'semantic-probe' && finding.metricId && !semantic.probes.includes(finding.metricId)) semantic.probes.push(finding.metricId);
    if (HIGHLIGHT_RULES.has(finding.ruleId)) {
      highlights.push({
        ruleId: finding.ruleId,
        metricId: finding.metricId ?? null,
        timeSec: finding.timeSec ?? null,
        message: finding.message,
      });
    }
  }
  return {
    rig: report.vrm?.rig ?? null,
    errors: report.summary?.errors ?? 0,
    warnings: report.summary?.warnings ?? 0,
    infos: report.summary?.infos ?? 0,
    calibrationRequired: report.summary?.calibrationRequired ?? 0,
    samples: report.summary?.samples ?? 0,
    expectations,
    semantic,
    highlights,
  };
}

/** 烘焙并跑指定 rig 的分析，返回摘要（不落盘到仓库）。 */
export async function analyzeAction({ id, rig = 'vrm0', sampleFps = 30, options = {} } = {}) {
  if (!MODELS[rig]) fail(`未知 rig：${rig}`);
  if (!fs.existsSync(MODELS[rig])) fail(`缺少模型文件：${MODELS[rig]}`);
  const { buffer } = bakeActionVrma(id, options);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbfm-workbench-'));
  try {
    const vrmaFile = path.join(dir, 'action.vrma');
    fs.writeFileSync(vrmaFile, buffer);
    const report = await analyzeVrmaJoints({
      vrmFile: MODELS[rig],
      vrmaFile,
      sampleFps,
      generatedAt: '2026-12-23T00:00:00.000Z',
    });
    return summarizeReport(report);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
