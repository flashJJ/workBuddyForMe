#!/usr/bin/env node
/**
 * v7.8 Task 3 全矩阵采样套件：两模型 × baseline/候选 × 2 轮 × 全场景 + 资源测量 + 截图。
 * 单次 CDP 会话顺序采集；原始 JSON 写临时目录，仓内只写汇总证据 JSON。
 * 用法：node scripts/avatar/v78-task3-suite.mjs --cdp=http://127.0.0.1:43142 \
 *   --raw-dir=D:/caches/temp --out=docs/plan/archive/v7/v7.8/evidence/task3-2026-12-17.json
 */
import { mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { sanitizeSamplerText } from './idle-presence-sample.mjs';
import {
  collectTask3Run, ensureTask3Pet, runTask3VisualLoopInPage, waitForTask3Ready, wakePetFacing,
} from './v78-task3-sample.mjs';
import { buildRunChecks } from './locomotion/v78-task3-metrics.mjs';
import {
  calibrationRecheck, FROZEN_T3_MODELS,
} from './locomotion/v78-task3-decide.mjs';
import { evaluateResourceBudgets } from './locomotion/v78-task3-resource.mjs';
import { getScenario } from './locomotion/v78-task3-path.mjs';

const MODELS = [
  { token: 'vrm:builtin:feibi', short: 'vrm0' },
  { token: 'vrm:vrm-599fc2c0-b347-4b31-8bc3-1fd9ea2dc0e6.vrm', short: 'vrm1' },
];

const ROUND1_ORDER = [
  ['R-static', 'baseline'], ['S1-const', 'baseline'], ['S1-const', 'candidate'],
  ['S2-short', 'baseline'], ['S2-short', 'candidate'],
  ['S3-stop', 'baseline'], ['S3-stop', 'candidate'],
  ['S4a-turn90', 'baseline'], ['S4a-turn90', 'candidate'],
  ['S4b-turn180', 'baseline'], ['S4b-turn180', 'candidate'],
  ['S5-walk30s', 'baseline'], ['S5-walk30s', 'candidate'],
];
const ROUND2_ORDER = [
  ['S5-walk30s', 'candidate'], ['S5-walk30s', 'baseline'],
  ['S4b-turn180', 'candidate'], ['S4b-turn180', 'baseline'],
  ['S4a-turn90', 'candidate'], ['S4a-turn90', 'baseline'],
  ['S3-stop', 'candidate'], ['S3-stop', 'baseline'],
  ['S2-short', 'candidate'], ['S2-short', 'baseline'],
  ['S1-const', 'candidate'], ['S1-const', 'baseline'],
  ['R-static', 'baseline'],
];

function parseArgs(argv) {
  const options = {
    cdp: 'http://127.0.0.1:43142', rawDir: path.join(os.tmpdir()),
    out: 'docs/plan/archive/v7/v7.8/evidence/task3-2026-12-17.json',
    models: null, campaign: null, renderMode: 'default',
  };
  for (let i = 0; i < argv.length; i += 1) {
    const [key, inline] = argv[i].split('=', 2);
    const value = () => inline ?? argv[++i];
    if (key === '--cdp') options.cdp = value();
    else if (key === '--raw-dir') options.rawDir = value();
    else if (key === '--out') options.out = value();
    else if (key === '--models') options.models = value().split(',').map((s) => s.trim()).filter(Boolean);
    else if (key === '--campaign') options.campaign = value();
    else if (key === '--render-mode') options.renderMode = value();
    else throw new Error(`未知参数：${key}`);
  }
  return options;
}

function isResourceRun(scenarioName, mode) {
  return (scenarioName === 'R-static' && mode === 'baseline') ||
    (scenarioName === 'S5-walk30s' && mode === 'candidate');
}

function compactRunSummary(summary) {
  return {
    label: summary.label, campaign: summary.campaign ?? null, renderMode: summary.renderMode ?? null,
    modelToken: summary.modelToken, mode: summary.mode,
    scenario: summary.scenario, round: summary.round, movementId: summary.movementId,
    externalOriginSource: summary.externalOriginSource, model: summary.model,
    calibration: summary.calibration, timing: summary.timing, bounds: summary.bounds,
    seriesValidation: summary.seriesValidation, rest: summary.rest,
    workbenchFinal: summary.workbenchFinal, metrics: summary.metrics,
    resource: summary.resource, heap: summary.heap, pageErrors: summary.pageErrors,
  };
}

async function captureVisualEvidence(page, rawDir, shortName, prefixBase, renderMode) {
  await wakePetFacing(page);
  await page.waitForTimeout(250);
  const screenshots = [];
  const shoot = async (name) => {
    const file = path.join(rawDir, `${prefixBase}-candidate-${name}.png`);
    await page.screenshot({ path: file, type: 'png' });
    screenshots.push(path.basename(file));
  };
  const singlePass = renderMode === 'single-pass';
  const startWalk = await page.evaluate((mode) => window.__vrmGaitWorkbench.start({
    actor: 0, command: { speed: 0.3, turnRate: 0 }, profile: {},
    manualStep: mode === 'single-pass', renderMode: mode,
  }), renderMode);
  if (startWalk?.ok) {
    if (singlePass) {
      const loop = page.evaluate(runTask3VisualLoopInPage, {
        actor: 0, command: { speed: 0.3, turnRate: 0 }, durationMs: 2400,
      });
      await page.waitForTimeout(700);
      await shoot('walk-t700');
      await page.waitForTimeout(500);
      await shoot('walk-t1200');
      await page.waitForTimeout(500);
      await shoot('walk-t1700');
      await loop;
    } else {
      await page.waitForTimeout(700);
      await shoot('walk-t700');
      await page.waitForTimeout(500);
      await shoot('walk-t1200');
      await page.waitForTimeout(500);
      await shoot('walk-t1700');
    }
  }
  await page.evaluate(() => window.__vrmGaitWorkbench.stop({ actor: 0 }));
  await page.waitForTimeout(400);
  const startTurn = await page.evaluate((mode) => window.__vrmGaitWorkbench.start({
    actor: 0, command: { speed: 0.15, turnRate: 1.0 }, profile: {},
    manualStep: mode === 'single-pass', renderMode: mode,
  }), renderMode);
  if (startTurn?.ok) {
    if (singlePass) {
      const loop = page.evaluate(runTask3VisualLoopInPage, {
        actor: 0, command: { speed: 0.15, turnRate: 1.0 }, durationMs: 2200,
      });
      await page.waitForTimeout(900);
      await shoot('turn-t900');
      await page.waitForTimeout(700);
      await shoot('turn-t1600');
      await loop;
    } else {
      await page.waitForTimeout(900);
      await shoot('turn-t900');
      await page.waitForTimeout(700);
      await shoot('turn-t1600');
    }
  }
  await page.evaluate(() => window.__vrmGaitWorkbench.stop({ actor: 0 }));
  await page.waitForTimeout(400);
  const baseFile = path.join(rawDir, `${prefixBase}-baseline-idle.png`);
  await page.screenshot({ path: baseFile, type: 'png' });
  screenshots.push(path.basename(baseFile));
  return screenshots;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const rawDir = path.resolve(options.rawDir);
  await mkdir(rawDir, { recursive: true });
  const { chromium } = await import('playwright');
  const browser = await chromium.connectOverCDP(options.cdp);
  const selectedModels = options.models
    ? MODELS.filter((m) => options.models.includes(m.short) || options.models.includes(m.token))
    : MODELS;
  const runs = [];
  const visualEvidence = [];
  const errors = [];
  const campaignTag = options.campaign ? `-${options.campaign}` : '';
  try {
    for (const model of selectedModels) {
      console.log(`[suite] 打开模型 ${model.short} (${model.token})`);
      const pet = await ensureTask3Pet(browser, model.token);
      const page = pet.page;
      await waitForTask3Ready(page, 0, { requireWorkbench: true });
      await wakePetFacing(page);
      await page.waitForTimeout(350);
      let cdpSession = null;
      try {
        cdpSession = await page.context().newCDPSession(page);
        await cdpSession.send('Performance.enable');
      } catch { cdpSession = null; }
      const summaries = new Map();
      const roundOrders = [ROUND1_ORDER, ROUND2_ORDER];
      for (let round = 1; round <= 2; round += 1) {
        for (const [scenarioName, mode] of roundOrders[round - 1]) {
          const scenario = getScenario(scenarioName);
          const label = `wbfm-v78-t3${campaignTag}-${model.short}-${scenarioName}-${mode}-r${round}`;
          const resource = isResourceRun(scenarioName, mode);
          await wakePetFacing(page);
          const startedAt = Date.now();
          try {
            const { summary, rawFile } = await collectTask3Run({
              page, actor: 0, modelToken: model.token, mode, scenarioName, round,
              rawDir, prefix: label, resource, cdpSession, label,
              renderMode: options.renderMode, campaign: options.campaign,
            });
            summary.rawFile = rawFile;
            summaries.set(`${scenarioName}|${mode}|${round}`, summary);
            console.log(`[suite] ok ${label} samples=${summary.timing.samples} ` +
              `dur=${summary.timing.durationMs}ms tokens=${Date.now() - startedAt}ms`);
          } catch (error) {
            const message = sanitizeSamplerText(error?.message ?? String(error));
            console.error(`[suite] FAIL ${label}: ${message}`);
            errors.push({ label, modelToken: model.token, scenario: scenarioName, mode, round, message });
          }
          await page.waitForTimeout(350);
        }
      }
      // 校验/汇总：同模型同场景同轮 baseline 作为 candidate 的滑移参照。
      for (let round = 1; round <= 2; round += 1) {
        for (const scenarioName of ['S1-const', 'S2-short', 'S3-stop', 'S4a-turn90', 'S4b-turn180', 'S5-walk30s']) {
          const baseline = summaries.get(`${scenarioName}|baseline|${round}`);
          const candidate = summaries.get(`${scenarioName}|candidate|${round}`);
          if (baseline) {
            const checks = buildRunChecks({
              scenarioName, mode: 'baseline', metrics: baseline.metrics,
            });
            runs.push({ ...compactRunSummary(baseline), rawFile: baseline.rawFile, checks });
          }
          if (candidate) {
            const checks = buildRunChecks({
              scenarioName, mode: 'candidate', metrics: candidate.metrics,
              baselineMetrics: baseline?.metrics ?? null,
            });
            runs.push({ ...compactRunSummary(candidate), rawFile: candidate.rawFile, checks });
          }
        }
        const staticRun = summaries.get(`R-static|baseline|${round}`);
        if (staticRun) {
          runs.push({ ...compactRunSummary(staticRun), rawFile: staticRun.rawFile, checks: [] });
        }
      }
      try {
        const prefixBase = `wbfm-v78-t3${campaignTag}-${model.short}`;
        const shots = await captureVisualEvidence(page, rawDir, model.short, prefixBase, options.renderMode);
        visualEvidence.push({ modelToken: model.token, short: model.short, renderMode: options.renderMode, screenshots: shots });
      } catch (error) {
        errors.push({ label: `visual-${model.short}`, message: sanitizeSamplerText(error?.message ?? String(error)) });
      }
    }
  } finally {
    await browser.close();
  }
  const calibrations = [];
  for (const model of MODELS) {
    const run = runs.find((row) => row.modelToken === model.token && row.mode === 'candidate') ??
      runs.find((row) => row.modelToken === model.token);
    if (!run) {
      calibrations.push({ modelToken: model.token, ok: false, reason: 'missing-run', fields: {} });
      continue;
    }
    const calibration = run.calibration;
    calibrations.push(calibrationRecheck({
      modelToken: model.token,
      calibration: { ...calibration, windowBounds: calibration.windowBounds ?? null },
    }));
  }
  const baselineByModel = {}, candidateByModel = {};
  for (const model of MODELS) {
    baselineByModel[model.token] = runs
      .filter((row) => row.modelToken === model.token && row.scenario === 'R-static' &&
        row.mode === 'baseline' && row.resource)
      .sort((a, b) => a.round - b.round).map((row) => row.resource);
    candidateByModel[model.token] = runs
      .filter((row) => row.modelToken === model.token && row.scenario === 'S5-walk30s' &&
        row.mode === 'candidate' && row.resource)
      .sort((a, b) => a.round - b.round).map((row) => row.resource);
  }
  const resourceEvaluation = evaluateResourceBudgets({
    models: MODELS.map((m) => m.token), baselineByModel, candidateByModel,
  });
  const calibrationSummary = calibrations.map((item) => ({
    modelToken: item.modelToken, ok: item.ok, reason: item.reason ?? null,
    failedFields: item.failedFields ?? [], fields: item.fields,
  }));
  const isRound2 = options.campaign === 'r2';
  const evidence = {
    schema: '7.8-task3-evidence-v1',
    campaign: options.campaign,
    renderMode: options.renderMode,
    capturedAt: new Date().toISOString(),
    freeze: isRound2 ? {
      ref: 'docs/plan/archive/v7/v7.8/freeze-2026-12-17-r2.md',
      approvedAt: '2026-12-17T02:32:18+08:00',
      approvedBy: 'user + independent-review (conditional PASS, P0 closed by user approval)',
      thresholdsFrozen: true,
    } : {
      ref: 'docs/plan/archive/v7/v7.8/freeze-2026-12-17.md',
      approvedAt: '2026-12-17T00:52:15+08:00',
      approvedBy: 'user + independent-review (conditional PASS, P1/P2 addressed)',
      thresholdsFrozen: true,
    },
    environment: {
      os: os.platform(), node: process.version,
      cdp: options.cdp,
      rawDirLabel: 'D:/caches/temp (raw JSON/screenshots not committed)',
      externalOriginSource: 'virtual-forward-path',
      renderMode: options.renderMode,
    },
    limitations: [
      '虚拟外部路径不是真实 BrowserWindow.setBounds / 主进程位移；不得作为 Task 4/7 真窗口证据。',
      'groundY/legLength 阈值固定用 Task 1 标定值；Task 3 采集的 modelScale/host/camera/dipToMeters 需与冻结表偏差 ≤0.5%。',
      'baseline 定义为同模型/窗口/机位/虚拟路径但不启动 __vrmGaitWorkbench（idle+插值），只提供滑移参照与数据完整性检查。',
      '原始脱敏 JSON 与截图保存在系统临时目录，仓内仅留本汇总。',
      ...(isRound2 ? ['Round 2 仅把 dev 隔离工装渲染同步改为 single-pass（在现有产品 render 内注入步态姿态，不额外 render）；步态目标/参数/阈值/预算未改。'] : []),
    ],
    models: MODELS.map((m) => ({
      token: m.token, short: m.short, frozen: FROZEN_T3_MODELS[m.token] ?? null,
    })),
    calibrations: calibrationSummary,
    runs,
    visualEvidence,
    resourceEvaluation,
    compatibility: null,
    naturalness: null,
    suiteErrors: errors,
  };
  const outPath = path.resolve(options.out);
  await mkdir(path.dirname(outPath), { recursive: true });
  await writeFile(outPath, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
  console.log(JSON.stringify({
    out: outPath, runs: runs.length, visualEvidence, calibrations: calibrationSummary,
    resourceStatus: resourceEvaluation.status, suiteErrors: errors,
  }, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`[v78-task3-suite] ${sanitizeSamplerText(error?.message ?? error)}`);
    process.exitCode = 1;
  });
}
