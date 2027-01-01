#!/usr/bin/env node
/**
 * ENG-04 变异得分 ratchet：读取 Stryker JSON 报告并与 scripts/.mutation-baseline.json 比较。
 * 口径与 scripts/mutation-summary.mjs 一致：有效变异体排除 Ignored/CompileError；
 * 击杀 = Killed + Timeout；总分 = 击杀 / 有效 × 100，按 1 位小数比较（低于基线即失败）。
 *
 * 用法：node scripts/check-mutation-ratchet.mjs [report.json]
 * 报告默认 reports/mutation/reliability.json（`pnpm mutate:reliability` 产出）。
 * 基线只增不减；提高或降低基线都必须评审并在提交说明里写明理由。
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_REPORT = join(ROOT, 'reports', 'mutation', 'reliability.json');
export const DEFAULT_BASELINE = join(ROOT, 'scripts', '.mutation-baseline.json');
const INVALID_STATUSES = new Set(['Ignored', 'CompileError']);

const round1 = (value) => Math.round(value * 10) / 10;

/** 与 mutation-summary.mjs 相同口径的统计：总分按 valid 口径，文件分按 击杀+存活+未覆盖 口径 */
export function computeMutationScore(report) {
  let total = 0;
  let valid = 0;
  let detected = 0;
  let survived = 0;
  let noCoverage = 0;
  const files = [];
  for (const [path, result] of Object.entries(report?.files ?? {})) {
    let fileDetected = 0;
    let fileSurvived = 0;
    let fileNoCoverage = 0;
    let fileValid = 0;
    for (const mutant of result?.mutants ?? []) {
      total += 1;
      if (INVALID_STATUSES.has(mutant.status)) continue;
      valid += 1;
      fileValid += 1;
      if (mutant.status === 'Killed' || mutant.status === 'Timeout') {
        detected += 1;
        fileDetected += 1;
      } else if (mutant.status === 'Survived') {
        survived += 1;
        fileSurvived += 1;
      } else if (mutant.status === 'NoCoverage') {
        noCoverage += 1;
        fileNoCoverage += 1;
      }
    }
    const judged = fileDetected + fileSurvived + fileNoCoverage;
    files.push({
      path,
      valid: fileValid,
      detected: fileDetected,
      survived: fileSurvived,
      noCoverage: fileNoCoverage,
      score: judged === 0 ? 100 : round1((fileDetected / judged) * 100),
    });
  }
  return {
    total,
    valid,
    detected,
    survived,
    noCoverage,
    score: valid === 0 ? 0 : round1((detected / valid) * 100),
    files,
  };
}

/** 比较报告得分与基线；返回判定与可读原因（纯函数，供测试与 CLI 共用） */
export function evaluateMutationRatchet(result, baseline) {
  const baselineScore = Number(baseline?.score);
  if (!Number.isFinite(baselineScore) || baselineScore < 0 || baselineScore > 100) {
    return { ok: false, baselineScore: null, delta: null, reason: '基线文件缺少有效 score（0–100）' };
  }
  if (!result || result.valid === 0) {
    return {
      ok: false,
      baselineScore,
      delta: null,
      reason: '报告没有有效变异体（files 为空或全部被忽略），无法证明变异得分',
    };
  }
  const delta = round1(result.score - baselineScore);
  if (result.score < baselineScore) {
    return {
      ok: false,
      baselineScore,
      delta,
      reason: `变异得分下降 ${Math.abs(delta).toFixed(1)} 个百分点（基线 ${baselineScore.toFixed(1)}%，实测 ${result.score.toFixed(1)}%）；请补测试，确需调整基线须评审`,
    };
  }
  return { ok: true, baselineScore, delta, reason: '得分不低于基线' };
}

function fail(message) {
  console.error(`mutation-ratchet: FAIL ${message}`);
  process.exit(1);
}

function main() {
  const reportArg = process.argv.slice(2).find((arg) => !arg.startsWith('--'));
  const reportPath = reportArg ? resolve(reportArg) : DEFAULT_REPORT;
  if (!existsSync(reportPath)) {
    fail(`未找到 Stryker JSON 报告 ${reportPath}；先运行 pnpm mutate:reliability`);
  }
  if (!existsSync(DEFAULT_BASELINE)) fail(`缺少基线文件 ${DEFAULT_BASELINE}`);
  let report;
  let baseline;
  try {
    report = JSON.parse(readFileSync(reportPath, 'utf8'));
  } catch (error) {
    fail(`报告不是合法 JSON：${error instanceof Error ? error.message : String(error)}`);
  }
  try {
    baseline = JSON.parse(readFileSync(DEFAULT_BASELINE, 'utf8'));
  } catch (error) {
    fail(`基线不是合法 JSON：${error instanceof Error ? error.message : String(error)}`);
  }
  const result = computeMutationScore(report);
  const verdict = evaluateMutationRatchet(result, baseline);
  const summary = `得分 ${result.score.toFixed(1)}%（有效 ${result.valid} / 击杀 ${result.detected} / 存活 ${result.survived} / 未覆盖 ${result.noCoverage}；文件 ${result.files.length}）`;
  if (!verdict.ok) fail(`${summary}；${verdict.reason}`);
  console.log(
    `mutation-ratchet: PASS ${summary}；基线 ${verdict.baselineScore.toFixed(1)}%（${verdict.delta >= 0 ? '+' : ''}${verdict.delta.toFixed(1)}）`,
  );
  for (const file of result.files) {
    const short = file.path.replace(/^packages\/core\/src\/flow\/reliability\//, '');
    console.log(
      `  - ${short}: ${file.score.toFixed(1)}%（有效 ${file.valid} / 击杀 ${file.detected} / 存活 ${file.survived} / 未覆盖 ${file.noCoverage}）`,
    );
  }
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : '';
if (invokedPath === fileURLToPath(import.meta.url)) main();
