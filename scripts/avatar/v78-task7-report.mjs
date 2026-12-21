#!/usr/bin/env node
/**
 * 把 Task7 短测/长跑原始汇总压成仓内证据 JSON（原始日志/JSONL/截图保留在 rawDir）。
 * 用法：
 *   node scripts/avatar/v78-task7-report.mjs --raw-dir=D:/caches/temp/... \
 *     --short=short-summary.json --long=long-summary.json \
 *     --out=docs/plan/archive/v7/v7.8/evidence/task7-2026-12-17.json [--gates=...json]
 * 输出明确标注 awaiting-independent-review，不写最终 PASS；TR-7.3 待用户评分。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

function parseArgs(argv) {
  const options = {
    rawDir: 'D:/caches/temp/wbfm-v78-t7-final2',
    short: 'short-summary.json',
    long: 'long-summary.json',
    out: 'docs/plan/archive/v7/v7.8/evidence/task7-2026-12-17.json',
    gates: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const [key, inline] = argv[i].split('=', 2);
    const value = () => inline ?? argv[++i];
    if (key === '--raw-dir') options.rawDir = value();
    else if (key === '--short') options.short = value();
    else if (key === '--long') options.long = value();
    else if (key === '--out') options.out = value();
    else if (key === '--gates') options.gates = value();
    else throw new Error(`未知参数：${key}`);
  }
  return options;
}

function readJson(file) {
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, 'utf8'));
}

function compactResourceRun(run) {
  if (!run) return null;
  return {
    label: run.label, modelShort: run.modelShort, mode: run.mode, round: run.round,
    durationMs: run.durationMs,
    cpuAvailable: run.cpuAvailable, cpuAveragePct: run.cpuAveragePct, cpuSampleCount: run.cpuSampleCount,
    gpuAvailable: run.gpuAvailable, gpuAveragePct: run.gpuAveragePct, gpuSampleCount: run.gpuSampleCount,
    gpuReason: run.gpuReason,
    scriptDurationMsPerSec: run.scriptDurationMsPerSec,
    rafP95AvgMs: run.rafP95AvgMs, heapStartMB: run.heapStartMB, heapPeakMB: run.heapPeakMB, heapEndMB: run.heapEndMB,
    sampleIntervalP95Ms: run.sampleIntervalP95Ms, frameP50Ms: run.frameP50Ms, frameMaxMs: run.frameMaxMs,
    fps: run.fps, productWrites: run.productWrites, setupWrites: run.setupWrites,
    avgWritesHz: run.avgWritesHz, maxWritesIn1s: run.maxWritesIn1s, minGapMs: run.minGapMs,
    outsideArbiter: run.outsideArbiter, setPositionCount: run.setPositionCount, sizeKeys: run.sizeKeys,
    sources: run.sources, roamState: run.roamState, movingFraction: run.movingFraction,
    appliedFramesDelta: run.appliedFramesDelta, dipToMeters: run.dipToMeters,
    restHashBefore: run.restHashBefore, restHashAfter: run.restHashAfter,
    pageErrorCount: run.pageErrorCount, pageErrors: run.pageErrors,
  };
}

function compactCycleRecord(r) {
  return {
    index: r.index, kind: r.kind, started: r.started, stopped: r.stopped,
    reversalObserved: r.reversalObserved, directionAfterReversal: r.directionAfterReversal,
    ok: r.ok, error: r.error, movementId: r.movementId,
    startLatencyMs: r.startLatencyMs, stopLatencyMs: r.stopLatencyMs, reversalAtMs: r.reversalAtMs,
    writesDelta: r.writesDelta, boundsMoved: r.boundsMoved,
  };
}

function compactTakeoverRecord(r) {
  return {
    index: r.index, kind: r.kind, ok: r.ok, error: r.error,
    roamStopped: r.roamStopped, sizeFixed: r.sizeFixed, windowAlive: r.windowAlive,
    settleMs: r.settleMs, sourceDelta: r.sourceDelta, postRoamWrites: r.postRoamWrites,
    writesDelta: r.writesDelta, boundsBefore: r.boundsBefore, boundsAfter: r.boundsAfter,
  };
}

function compactCloseOpenRecord(r) {
  return {
    index: r.index, kind: r.kind, fromToken: r.fromToken, targetToken: r.targetToken,
    ok: r.ok, error: r.error, modelReady: r.modelReady, sizeFixed: r.sizeFixed,
    roamResumed: r.roamResumed, windowAlive: r.windowAlive,
    generationBefore: r.generationBefore, generationAfter: r.generationAfter,
    movementId: r.movementId, writesWhileClosed: r.writesWhileClosed, readyRig: r.readyRig,
    putSettings: r.putSettings ?? null,
  };
}

function compactDisplayRecord(d) {
  return {
    label: d.label, displayId: d.displayId, bounds: d.bounds, workArea: d.workArea,
    scaleFactor: d.scaleFactor, primary: d.primary, pass: d.pass, error: d.error,
    placedBounds: d.placedBounds, actualSizeKeys: d.actualSizeKeys,
    appliedFramesDelta: d.appliedFramesDelta, dipToMeters: d.dipToMeters,
    negativeCoordinatesObserved: d.negativeCoordinatesObserved,
    spatialDisplayMatched: d.spatialDisplayMatched,
    writeEvaluation: d.writeEvaluation
      ? { status: d.writeEvaluation.status, avgHz: d.writeEvaluation.avgHz, checks: d.writeEvaluation.checks }
      : null,
    pageErrors: d.pageErrors,
  };
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const rawDir = path.resolve(options.rawDir);
  const short = readJson(path.resolve(rawDir, options.short));
  const long = readJson(path.resolve(rawDir, options.long));
  const gates = options.gates ? readJson(path.resolve(options.gates)) : null;
  if (!short && !long) throw new Error(`rawDir 下缺少 short/long 汇总：${rawDir}`);

  const shortEvidence = short ? {
    capturedAt: short.finishedAt,
    settingsChain: short.settingsChain,
    calibrations: short.calibrations,
    resources: short.resources ? {
      evaluation: short.resources.evaluation,
      mainWindowHiddenForIsolation: short.resources.mainWindowHiddenForIsolation ?? null,
      previousAttempts: short.resources.previousAttempts ?? null,
      runs: short.resources.runs.map(compactResourceRun),
    } : null,
    cycles: short.cycles ? {
      summary: short.cycles.summary,
      writeEvaluation: short.cycles.writeEvaluation,
      phaseDurationMs: short.cycles.phaseDurationMs,
      records: short.cycles.records.map(compactCycleRecord),
    } : null,
    takeovers: short.takeovers ? {
      summary: short.takeovers.summary,
      writeEvaluation: short.takeovers.writeEvaluation,
      calibration: short.takeovers.calibration,
      phaseDurationMs: short.takeovers.phaseDurationMs,
      records: short.takeovers.records.map(compactTakeoverRecord),
    } : null,
    closeOpen: short.closeOpen ? {
      summary: short.closeOpen.summary,
      records: short.closeOpen.records.map(compactCloseOpenRecord),
    } : null,
    pauseMatrix: short.pauseMatrix,
    environment: short.environment ? {
      displays: short.environment.displays,
      displayRecords: short.environment.displayRecords.map(compactDisplayRecord),
      displayChanged: short.environment.displayChanged,
      osEnv: short.environment.osEnv,
      cases: short.environment.cases,
    } : null,
    screenshots: short.screenshots,
    foregroundGuard: short.foregroundGuard,
    pageErrors: short.pageErrors,
  } : null;

  const longEvidence = long ? {
    capturedAt: long.finishedAt,
    rawJsonl: long.jsonlPath,
    model: long.model,
    requestedDurationMs: long.requestedDurationMs,
    wallDurationMs: long.wallDurationMs,
    sampleCount: long.sampleCount,
    baseline: long.baseline,
    end: long.end,
    analysis: long.analysis,
    screenshots: long.screenshots,
    foregroundGuard: long.foregroundGuard,
    pageErrors: long.pageErrors,
    probeErrors: long.probeErrors,
  } : null;

  const blockedEnvs = short?.environment?.cases?.filter((c) => c.status === 'blocked') ?? [];
  const calibrationFix = {
    foundBy: 'Task7 真机 smoke（修复前 roamingDebug.dipToMeters=0.00328436，对应构造时预取景 camera.z=2.5）',
    symptom: 'RoamingGaitLayer 在 VrmController 构造时按未取景相机锁死 dipToMeters，实际取景后 camera.z=3，步态速度 76.28×0.003284=0.2505 world/s，较 Task1/3 标定 0.30 world/s 偏慢约 16.5%（超出 AC-5 ≤10% 目标偏差）',
    fix: 'apps/web/src/features/avatar/animation/locomotion/roaming/roaming-gait-layer.ts 保存相机引用与 hostHeight，按当前相机动态计算 dipToMeters（snapshot 与 applyFrame 同步）；roaming-gait-layer.test.ts 新增预取景→取景后重标定回归测试',
    verifiedDipToMeters: '≈0.00394123（host 480、camera z=3、fov=35），与 Task1 0.00393304 偏差 0.208%；76.28 DIP/s × dip ≈0.3007 world/s（偏差 0.23%）',
    regression: 'apps/web/src/features/avatar/animation/locomotion/roaming/roaming-gait-layer.test.ts 4 tests passed',
  };

  const tr73 = {
    status: 'pending-user-rating',
    scale: '1-5',
    threshold: '每项 ≥4；严重“滑动/失控/挡操作”任一项即不通过',
    scores: {
      naturalness: null,
      controllability: null,
      disturbance: null,
      stopRecoverability: null,
    },
    media: {
      vrm0: short?.screenshots?.vrm0 ?? null,
      vrm1: short?.screenshots?.vrm1 ?? null,
      note: 'rawDir/screens/ 下为本次真机运行实时截图（非合成/非回放）；请用户本人评分后填入',
    },
  };

  const evidence = {
    schema: '7.8-task7-evidence-v1',
    task: 'Task 7 真机长跑、资源与独立评审准备',
    date: '2026-12-17',
    overallStatus: 'awaiting-independent-review',
    selfCertifiedPass: false,
    freezeRef: 'docs/plan/archive/v7/v7.8/freeze-2026-12-17-r2.md',
    acceptanceAddressed: ['AC-1', 'AC-2', 'AC-3', 'AC-4', 'AC-5', 'AC-6'],
    testRequirements: {
      'TR-7.1': {
        status: short ? 'evidence-collected-awaiting-review' : 'partial',
        note: '所有宣称覆盖环境均有本次真机运行证据；未覆盖环境明确 blocked；原始样本与失败/卡顿记录保留（失败记录不删除）。',
        blockedEnvironments: blockedEnvs.map((c) => ({ id: c.id, reason: c.reason ?? null })),
        environmentCases: short?.environment?.cases ?? null,
      },
      'TR-7.2': {
        status: long ? 'evidence-collected-awaiting-review' : 'pending-long-run',
        note: '30 分钟长跑（feibi/VRM0）窗口存活、尺寸无漂移、监听器/定时器稳态、REST 未污染、长跑增量预算与短资源预算见 short/long 明细；是否满足由独立评审复核。',
        longAnalysis: long?.analysis ?? null,
        shortResourcesStatus: short?.resources?.evaluation?.status ?? null,
      },
      'TR-7.3': tr73,
    },
    defectsFoundAndFixed: [calibrationFix],
    environment: short ? {
      osEnv: short.osEnv,
      displays: short.displays,
      initial: short.initial,
      rawDir,
      dataRoot: short.dataRoot,
      userDataDir: short.userDataDir,
    } : null,
    short: shortEvidence,
    longRun: longEvidence,
    gates: gates ?? null,
    limitations: [
      '125% DPI、任务栏自动隐藏、远程桌面、真实 OS 睡眠、物理拔屏在当前环境不可安全覆盖，明确 blocked；睡眠/锁屏/电池暂停通过 powerMonitor 事件注入验证，拔屏邻近路径通过跨屏强制移动 display-changed 安全停止验证。',
      '30 分钟长跑为当前主屏 + feibi（VRM0）；VRM1 已在短资源、换模型与多屏测试覆盖，未单独跑 30 分钟。',
      'Windows 150% 缩放下透明置顶窗口实际 getBounds 存在 270/271×481 的 ±1 DIP 取整，已按 ±2 DIP 容差校验“无漂移/不棘轮”；setBounds 请求尺寸严格校验 270×480。',
      '真实鼠标硬件拖动未使用；拖拽/抛掷通过 koffi user32 真实移动系统光标并驱动 pet: dragBegin/dragTo/dragEnd IPC；点击接管为真实右键命中盒触发 showMenu 并 ESC 关闭。',
      '宿主桌面存在外部全屏应用（Trae CN）间歇抢占前台；工装仅在外部全屏窗口抢占前台时真实点击回本应用主窗（foregroundGuard 统计如实记录），产品保守全屏暂停逻辑本身仍由 fullscreen-window 用例验证。',
      '资源测量在 baseline 与 candidate 同条件下隐藏主窗（避免聊天页后台轮询/渲染噪声干扰），并保留此前所有测量尝试（含超限样本）于 resources.previousAttempts；短资源预算阈值未改（沿用 freeze-r2）。',
      '延迟/失败样本均保留在 rawDir（long-samples.jsonl、short-summary.json、各 Electron/Next 日志）；仓内只存汇总。',
      'Task 7 不自我认证最终 PASS；TR-7.3 需用户本人按 1–5 分评分，之后交独立 Review 复核。',
    ],
    independentReview: {
      status: 'pending',
      note: '等待独立 Review；本证据文件不写最终 PASS，也不替代用户 TR-7.3 评分。',
    },
  };
  const outPath = path.resolve(options.out);
  mkdirSync(path.dirname(outPath), { recursive: true });
  writeFileSync(outPath, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
  console.log(JSON.stringify({
    out: outPath,
    overallStatus: evidence.overallStatus,
    short: Boolean(short), long: Boolean(long), gates: Boolean(gates),
    resources: short?.resources?.evaluation?.status ?? null,
    cycles: short?.cycles?.summary?.status ?? null,
    takeovers: short?.takeovers?.summary?.status ?? null,
    closeOpen: short?.closeOpen?.summary?.status ?? null,
    pause: short?.pauseMatrix ? `${short.pauseMatrix.passCount}/${short.pauseMatrix.total}` : null,
    longStatus: long?.analysis?.status ?? null,
  }, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
