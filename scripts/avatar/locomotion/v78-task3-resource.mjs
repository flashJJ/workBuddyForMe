/**
 * v7.8 Task 3 资源预算：Windows 计数器（CPU/GPU 3D）采集与冻结预算判定。
 * CPU/GPU 计数在 Electron dev 同会话内由 PowerShell Get-Counter 采集；
 * GPU 计数器不可用或无法绑定 Electron PID 时状态为 unavailable（不得 go）。
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const COUNTER_SCRIPT = path.join(here, 'v78-task3-counters.ps1');

export const FROZEN_RESOURCE_BUDGETS = Object.freeze({
  cpuDeltaPpMax: 8,
  scriptDurationFactor: 1.25,
  scriptDurationAddMsPerSec: 10,
  gpuDeltaPpMax: 5,
  frameIntervalP95MsMax: 45,
  rafP95Factor: 1.25,
  rafP95AddMs: 3,
  heapPeakAddMB: 48,
  virtualPathUpdateHzMax: 30,
  realSetBoundsMax: 0,
});

const finite = (value) => typeof value === 'number' && Number.isFinite(value);
const mean = (values) => values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : null;
const round = (value, digits = 3) => finite(value) ? Number(value.toFixed(digits)) : null;

/** 解析 PowerShell 输出：READY 行 + 最终 JSON 行。 */
export function parseCounterOutput(stdout) {
  const lines = String(stdout ?? '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  let readyInfo = null, result = null;
  for (const line of lines) {
    if (line.startsWith('READY ')) {
      try { readyInfo = JSON.parse(line.slice('READY '.length)); } catch { readyInfo = null; }
      continue;
    }
    if (line.startsWith('{')) {
      try {
        const parsed = JSON.parse(line);
        if (parsed && typeof parsed === 'object' && 'samples' in parsed) result = parsed;
      } catch { /* ignore non-JSON lines */ }
    }
  }
  return { readyInfo, result };
}

/** CPU 为全 Electron 进程进程 % Processor Time 之和；GPU 为匹配 Electron PID 的 3D engine 合计。 */
export function summarizeCounterResult(result) {
  if (!result || typeof result !== 'object') {
    return { cpuAvailable: false, cpuAveragePct: null, gpuAvailable: false, gpuAveragePct: null,
      gpuReason: 'missing-result', sampleCount: 0, cpuSampleCount: 0, gpuSampleCount: 0, error: null };
  }
  const rows = Array.isArray(result.samples) ? result.samples : [];
  const cpuRows = rows.filter((row) => finite(row?.cpuSum) && (row?.cpuInstances ?? 0) > 0);
  const gpuRows = rows.filter((row) => finite(row?.gpu3dSum) && (row?.gpuInstances ?? 0) > 0);
  const cpuAvailable = result.cpuAvailable === true && cpuRows.length > 0;
  const gpuAvailable = result.gpuAvailable === true && gpuRows.length > 0;
  return {
    cpuAvailable,
    cpuAveragePct: cpuAvailable ? round(mean(cpuRows.map((row) => row.cpuSum)), 3) : null,
    cpuSampleCount: cpuRows.length,
    gpuAvailable,
    gpuAveragePct: gpuAvailable ? round(mean(gpuRows.map((row) => row.gpu3dSum)), 3) : null,
    gpuSampleCount: gpuRows.length,
    gpuReason: gpuAvailable ? null : (result.gpuReason ?? (result.error ? 'counter-error' : 'unavailable')),
    sampleCount: rows.length,
    error: result.error ?? null,
  };
}

/** 启动 PowerShell 采样；ready resolve 时页面场景应同时开始，done resolve 时返回解析后的结果。 */
export function startElectronCounters(options = {}) {
  const {
    samples = 31, intervalSeconds = 1, processName = 'electron',
    repoHint = 'workBuddyForMe', timeoutMs = (samples + 10) * intervalSeconds * 1000,
  } = options;
  const startedAt = Date.now();
  const child = spawn('powershell.exe', [
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', COUNTER_SCRIPT,
    '-Samples', String(samples), '-IntervalSeconds', String(intervalSeconds),
    '-ProcessName', processName, '-RepoHint', repoHint,
  ], { windowsHide: true });
  let stdout = '', stderr = '';
  let readyResolve;
  let readyDone = false;
  const ready = new Promise((resolve) => { readyResolve = resolve; });
  const done = new Promise((resolve) => {
    const timer = setTimeout(() => {
      try { child.kill(); } catch { /* ignore */ }
    }, timeoutMs);
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
      if (!readyDone && stdout.includes('READY ')) {
        const parsed = parseCounterOutput(stdout);
        if (parsed.readyInfo) { readyDone = true; readyResolve(parsed.readyInfo); }
      }
    });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    child.on('error', (error) => {
      clearTimeout(timer);
      if (!readyDone) { readyDone = true; readyResolve(null); }
      resolve({ ready: false, exitCode: null, stdout, stderr: `${stderr}${error.message}`, error: error.message });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (!readyDone) { readyDone = true; readyResolve(null); }
      const parsed = parseCounterOutput(stdout);
      resolve({
        ready: Boolean(parsed.readyInfo), exitCode: code, stdout, stderr,
        raw: parsed.result, summary: summarizeCounterResult(parsed.result),
        wallMs: Date.now() - startedAt,
      });
    });
  });
  return { ready, done, child, startedAt };
}

function check(id, status, value, threshold, detail) {
  return { id, status, value: value ?? null, threshold: threshold ?? null, ...(detail ? { detail } : {}) };
}

/**
 * 资源预算判定：每模型 2 轮静态（baseline）+ 2 轮 S5 walk（candidate），取均值比较并保留每轮值。
 * 任一资源项不可用/缺失 -> unavailable；超限 -> fail。
 */
export function evaluateResourceBudgets({ models, baselineByModel, candidateByModel }) {
  const checks = [];
  const details = {};
  for (const model of models) {
    const baseRuns = Array.isArray(baselineByModel?.[model]) ? baselineByModel[model] : [];
    const candRuns = Array.isArray(candidateByModel?.[model]) ? candidateByModel[model] : [];
    const modelChecks = [];
    const push = (id, status, value, threshold, detail) => {
      const item = { ...check(id, status, value, threshold, detail), model };
      modelChecks.push(item);
      checks.push(item);
    };
    if (baseRuns.length < 2 || candRuns.length < 2) {
      push('resource-samples', 'unavailable', { baseline: baseRuns.length, candidate: candRuns.length }, 2);
      details[model] = { modelChecks };
      continue;
    }
    const metric = (runs, key) => runs.map((run) => run?.[key]);
    const means = (runs, key) => {
      const values = metric(runs, key);
      return values.every(finite) ? mean(values) : null;
    };
    // CPU
    const baseCpu = means(baseRuns, 'cpuAveragePct');
    const candCpu = means(candRuns, 'cpuAveragePct');
    if (baseCpu === null || candCpu === null) {
      push('cpu', 'unavailable', { baseline: baseCpu, candidate: candCpu }, FROZEN_RESOURCE_BUDGETS.cpuDeltaPpMax);
    } else {
      const delta = candCpu - baseCpu;
      push('cpu', delta <= FROZEN_RESOURCE_BUDGETS.cpuDeltaPpMax ? 'pass' : 'fail',
        { baselineMeanPct: round(baseCpu, 3), candidateMeanPct: round(candCpu, 3), deltaPp: round(delta, 3),
          baselineRuns: metric(baseRuns, 'cpuAveragePct'), candidateRuns: metric(candRuns, 'cpuAveragePct') },
        FROZEN_RESOURCE_BUDGETS.cpuDeltaPpMax);
    }
    // ScriptDuration rate
    const baseScript = means(baseRuns, 'scriptDurationMsPerSec');
    const candScript = means(candRuns, 'scriptDurationMsPerSec');
    const scriptLimit = baseScript === null ? null
      : baseScript * FROZEN_RESOURCE_BUDGETS.scriptDurationFactor + FROZEN_RESOURCE_BUDGETS.scriptDurationAddMsPerSec;
    if (baseScript === null || candScript === null) {
      push('script-duration', 'unavailable', { baseline: baseScript, candidate: candScript }, null);
    } else {
      push('script-duration', candScript <= scriptLimit ? 'pass' : 'fail',
        { baselineMeanMsPerSec: round(baseScript, 3), candidateMeanMsPerSec: round(candScript, 3),
          limitMsPerSec: round(scriptLimit, 3) }, round(scriptLimit, 3));
    }
    // GPU
    const gpuUnavailable = [...baseRuns, ...candRuns].some((run) =>
      run?.gpuAvailable !== true || !finite(run?.gpuAveragePct));
    const baseGpu = means(baseRuns, 'gpuAveragePct');
    const candGpu = means(candRuns, 'gpuAveragePct');
    if (gpuUnavailable || baseGpu === null || candGpu === null) {
      push('gpu', 'unavailable', {
        baselineMeanPct: baseGpu, candidateMeanPct: candGpu,
        reasons: [...baseRuns, ...candRuns].map((run) => ({ gpuAvailable: run?.gpuAvailable ?? false,
          gpuReason: run?.gpuReason ?? null })),
      }, FROZEN_RESOURCE_BUDGETS.gpuDeltaPpMax);
    } else {
      const delta = candGpu - baseGpu;
      push('gpu', delta <= FROZEN_RESOURCE_BUDGETS.gpuDeltaPpMax ? 'pass' : 'fail',
        { baselineMeanPct: round(baseGpu, 3), candidateMeanPct: round(candGpu, 3), deltaPp: round(delta, 3) },
        FROZEN_RESOURCE_BUDGETS.gpuDeltaPpMax);
    }
    // Frame interval P95 (S5 + static)
    const intervalValues = [...baseRuns, ...candRuns].map((run) => run?.sampleIntervalP95Ms);
    if (intervalValues.some((value) => !finite(value))) {
      push('frame-interval', 'unavailable', intervalValues, FROZEN_RESOURCE_BUDGETS.frameIntervalP95MsMax);
    } else {
      const maxInterval = Math.max(...intervalValues);
      push('frame-interval', maxInterval <= FROZEN_RESOURCE_BUDGETS.frameIntervalP95MsMax ? 'pass' : 'fail',
        { maxP95Ms: round(maxInterval, 3), valuesMs: intervalValues.map((v) => round(v, 3)) },
        FROZEN_RESOURCE_BUDGETS.frameIntervalP95MsMax);
    }
    // rAF callback p95 average
    const baseRaf = means(baseRuns, 'rafP95AvgMs');
    const candRaf = means(candRuns, 'rafP95AvgMs');
    const rafLimit = baseRaf === null ? null
      : baseRaf * FROZEN_RESOURCE_BUDGETS.rafP95Factor + FROZEN_RESOURCE_BUDGETS.rafP95AddMs;
    if (baseRaf === null || candRaf === null) {
      push('raf-callback', 'unavailable', { baseline: baseRaf, candidate: candRaf }, null);
    } else {
      push('raf-callback', candRaf <= rafLimit ? 'pass' : 'fail',
        { baselineMeanP95Ms: round(baseRaf, 3), candidateMeanP95Ms: round(candRaf, 3),
          limitMs: round(rafLimit, 3), baselineRuns: metric(baseRuns, 'rafP95AvgMs'),
          candidateRuns: metric(candRuns, 'rafP95AvgMs') }, round(rafLimit, 3));
    }
    // Heap peak
    const baseHeap = means(baseRuns, 'heapPeakMB');
    const candHeap = means(candRuns, 'heapPeakMB');
    const heapLimit = baseHeap === null ? null : baseHeap + FROZEN_RESOURCE_BUDGETS.heapPeakAddMB;
    if (baseHeap === null || candHeap === null) {
      push('heap', 'unavailable', { baseline: baseHeap, candidate: candHeap }, null);
    } else {
      push('heap', candHeap <= heapLimit ? 'pass' : 'fail',
        { baselineMeanPeakMB: round(baseHeap, 3), candidateMeanPeakMB: round(candHeap, 3),
          limitMB: round(heapLimit, 3), baselineRuns: metric(baseRuns, 'heapPeakMB'),
          candidateRuns: metric(candRuns, 'heapPeakMB') }, round(heapLimit, 3));
    }
    // setBounds=0 + 虚拟路径更新 ≤30Hz
    const boundsKnown = [...baseRuns, ...candRuns].every((run) => finite(run?.boundsDistinct) &&
      finite(run?.realSetBoundsObserved));
    const boundsOk = boundsKnown && [...baseRuns, ...candRuns].every((run) =>
      run.boundsDistinct === 1 && run.realSetBoundsObserved === 0);
    push('setbounds', !boundsKnown ? 'unavailable' : boundsOk ? 'pass' : 'fail',
      [...baseRuns, ...candRuns].map((run) => ({ boundsDistinct: run?.boundsDistinct ?? null,
        realSetBoundsObserved: run?.realSetBoundsObserved ?? null })),
      FROZEN_RESOURCE_BUDGETS.realSetBoundsMax);
    const candRates = candRuns.map((run) => run?.virtualPathUpdateRateHz);
    if (candRates.some((value) => !finite(value))) {
      push('virtual-path-rate', 'unavailable', candRates, FROZEN_RESOURCE_BUDGETS.virtualPathUpdateHzMax);
    } else {
      const maxRate = Math.max(...candRates);
      push('virtual-path-rate', maxRate <= FROZEN_RESOURCE_BUDGETS.virtualPathUpdateHzMax ? 'pass' : 'fail',
        { maxRateHz: round(maxRate, 3), ratesHz: candRates.map((v) => round(v, 3)) },
        FROZEN_RESOURCE_BUDGETS.virtualPathUpdateHzMax);
    }
    details[model] = { modelChecks };
  }
  const status = checks.some((item) => item.status === 'fail') ? 'fail'
    : checks.some((item) => item.status !== 'pass') ? 'unavailable' : 'pass';
  return { status, checks, details };
}
