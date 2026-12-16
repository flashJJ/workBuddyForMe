/**
 * v7.8 Task 7：真机长跑/资源/接管/环境矩阵的纯指标与预算判定。
 * 资源阈值直接复用 Task 3 冻结预算（freeze-2026-12-17-r2）；本模块只做
 * 可复算的汇总与 pass/fail/unavailable 判定，不修改任何阈值。
 */
import { FROZEN_RESOURCE_BUDGETS } from './v78-task3-resource.mjs';

export const TASK7_LONG_BUDGETS = Object.freeze({
  heapDeltaMBMax: 64,
  domNodesDeltaMax: 200,
  webglDeltaMax: 4,
  writesPerSecondMax: FROZEN_RESOURCE_BUDGETS.virtualPathUpdateHzMax,
  minWriteGapMs: 34,
});

const finite = (value) => typeof value === 'number' && Number.isFinite(value);
export const round = (value, digits = 3) => finite(value) ? Number(value.toFixed(digits)) : null;
export const mean = (values) => values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : null;
export function median(values) {
  const list = values.filter(finite).sort((a, b) => a - b);
  if (!list.length) return null;
  const mid = Math.floor(list.length / 2);
  return list.length % 2 ? list[mid] : (list[mid - 1] + list[mid]) / 2;
}
export function percentile(values, p) {
  const list = values.filter(finite).sort((a, b) => a - b);
  if (!list.length) return null;
  return list[Math.min(list.length - 1, Math.floor((list.length - 1) * p))];
}

const check = (id, status, value, threshold, detail) =>
  ({ id, status, value: value ?? null, threshold: threshold ?? null, ...(detail ? { detail } : {}) });
const overallStatus = (checks) => checks.some((item) => item.status === 'fail') ? 'fail'
  : checks.some((item) => item.status !== 'pass') ? 'unavailable' : 'pass';

/** 窗口写入日志统计（主进程 setBounds 补丁快照，单位 DIP/ms）。 */
export function evaluateWriteStats(input) {
  const {
    writes, durationMs, expectedWidth = 270, expectedHeight = 480,
    maxHz = TASK7_LONG_BUDGETS.writesPerSecondMax, requireProductWrites = false,
  } = input ?? {};
  const checks = [];
  if (!writes || !finite(durationMs) || durationMs <= 0) {
    return { status: 'unavailable', checks: [check('write-stats', 'unavailable', null, null)], avgHz: null };
  }
  const product = finite(writes.productCount) ? writes.productCount : 0;
  const maxIn1s = finite(writes.maxWritesIn1s) ? writes.maxWritesIn1s : 0;
  const avgHz = (product / durationMs) * 1000;
  const sizeKeys = Object.keys(writes.sizeKeys ?? {});
  const expectedKey = `${expectedWidth}x${expectedHeight}`;
  const sizesOk = sizeKeys.length > 0 && sizeKeys.every((key) => key === expectedKey);
  const outside = finite(writes.outsideArbiter) ? writes.outsideArbiter : null;
  const setPositionCount = finite(writes.setPositionCount) ? writes.setPositionCount : 0;
  if (requireProductWrites && product <= 0) {
    checks.push(check('write-observed', 'fail', { productCount: product }, '>0'));
  } else {
    checks.push(check('write-observed', 'pass', { productCount: product, setupCount: writes.setupCount ?? null }, '>0'));
  }
  checks.push(check('write-rate', avgHz <= maxHz && maxIn1s <= maxHz ? 'pass' : 'fail', {
    avgHz: round(avgHz, 3), maxWritesIn1s: maxIn1s,
    minGapMs: round(writes.minGapMs, 3), maxGapMs: round(writes.maxGapMs, 3),
  }, { maxHz, maxWritesIn1s: maxHz }));
  checks.push(check('write-size', sizesOk ? 'pass' : 'fail', { sizeKeys, expectedKey }, expectedKey));
  checks.push(check('write-arbiter-only',
    outside === null ? 'unavailable' : (outside === 0 && setPositionCount === 0 ? 'pass' : 'fail'),
    { outsideArbiter: outside, setPositionCount, sources: writes.sources ?? null }, 0));
  return { status: overallStatus(checks), checks, avgHz: round(avgHz, 3), productCount: product };
}

/** 30 分钟长跑：窗口/尺寸/REST/监听器/定时器/资源增量预算。 */
export function analyzeLongRun(input) {
  const {
    samples, writeStats, durationMs, pageErrors = [], expectedWidth = 270, expectedHeight = 480,
  } = input ?? {};
  const checks = [];
  if (!Array.isArray(samples) || samples.length < 2) {
    return { status: 'unavailable', checks: [check('long-samples', 'unavailable', samples?.length ?? 0, 2)] };
  }
  const valid = samples.filter((s) => s && typeof s === 'object');
  const alive = valid.every((s) => s.alive === true);
  checks.push(check('window-alive', alive ? 'pass' : 'fail',
    { samples: valid.length, lostSamples: valid.filter((s) => s.alive !== true).length }, 0));
  const sizes = valid.map((s) => {
    const b = s.bounds ?? {};
    return `${round(b.width, 2)}x${round(b.height, 2)}`;
  });
  const uniqueSizes = [...new Set(sizes)];
  const widthValues = valid.map((s) => s.bounds?.width).filter(finite);
  const heightValues = valid.map((s) => s.bounds?.height).filter(finite);
  const widthRange = widthValues.length ? Math.max(...widthValues) - Math.min(...widthValues) : null;
  const heightRange = heightValues.length ? Math.max(...heightValues) - Math.min(...heightValues) : null;
  const firstWidth = valid[0]?.bounds?.width;
  const lastWidth = valid.at(-1)?.bounds?.width;
  const firstHeight = valid[0]?.bounds?.height;
  const lastHeight = valid.at(-1)?.bounds?.height;
  const endDriftWidth = finite(firstWidth) && finite(lastWidth) ? Math.abs(lastWidth - firstWidth) : null;
  const endDriftHeight = finite(firstHeight) && finite(lastHeight) ? Math.abs(lastHeight - firstHeight) : null;
  const drift = {
    uniqueSizes, widthRange: round(widthRange, 3), heightRange: round(heightRange, 3),
    endDriftWidth: round(endDriftWidth, 3), endDriftHeight: round(endDriftHeight, 3),
    toleranceDip: 2,
    note: 'Windows 150% 缩放下透明窗 setBounds 的 DIP 取整允许 ±2；请求尺寸 270x480 由 write-size 单独严格校验',
  };
  const sizeOk = finite(widthRange) && finite(heightRange) &&
    widthRange <= 2 && heightRange <= 2 &&
    finite(endDriftWidth) && finite(endDriftHeight) &&
    endDriftWidth <= 2 && endDriftHeight <= 2;
  checks.push(check('window-size-stable', sizeOk ? 'pass' : 'fail', drift, 'range≤2 DIP / endDrift≤2 DIP'));
  const restHashes = valid.map((s) => s.restHash);
  const baselineRest = restHashes.find((hash) => typeof hash === 'string' && hash) ?? null;
  const restOk = baselineRest !== null && restHashes.every((hash) => hash === baselineRest);
  checks.push(check('rest-unpolluted', baselineRest === null ? 'unavailable' : restOk ? 'pass' : 'fail', {
    baselineRest, uniqueRestHashes: [...new Set(restHashes)],
  }, 1));
  const first = valid[0];
  const heaps = valid.map((s) => s.heapMB).filter(finite);
  const doms = valid.map((s) => s.domNodes).filter(finite);
  const heapPeak = heaps.length ? Math.max(...heaps) : null;
  const heapDelta = finite(first.heapMB) && heapPeak !== null ? heapPeak - first.heapMB : null;
  checks.push(check('long-heap-delta',
    heapDelta === null ? 'unavailable' : heapDelta <= TASK7_LONG_BUDGETS.heapDeltaMBMax ? 'pass' : 'fail',
    { baselineMB: round(first.heapMB, 3), peakMB: round(heapPeak, 3), endMB: round(heaps.at(-1), 3),
      deltaMB: round(heapDelta, 3) }, TASK7_LONG_BUDGETS.heapDeltaMBMax));
  const domPeak = doms.length ? Math.max(...doms) : null;
  const domDelta = finite(first.domNodes) && domPeak !== null ? domPeak - first.domNodes : null;
  checks.push(check('long-dom-delta',
    domDelta === null ? 'unavailable' : domDelta <= TASK7_LONG_BUDGETS.domNodesDeltaMax ? 'pass' : 'fail',
    { baseline: first.domNodes ?? null, peak: domPeak, end: doms.at(-1) ?? null, delta: domDelta },
    TASK7_LONG_BUDGETS.domNodesDeltaMax));
  const webglKeys = ['geometries', 'textures', 'programs'];
  const webgl = {};
  for (const key of webglKeys) {
    const values = valid.map((s) => s.resources?.[key]).filter(finite);
    const peak = values.length ? Math.max(...values) : null;
    const base = finite(first.resources?.[key]) ? first.resources[key] : null;
    const delta = base !== null && peak !== null ? peak - base : null;
    webgl[key] = { baseline: base, peak, end: values.at(-1) ?? null, delta };
    checks.push(check(`long-webgl-${key}`,
      delta === null ? 'unavailable' : delta <= TASK7_LONG_BUDGETS.webglDeltaMax ? 'pass' : 'fail',
      webgl[key], TASK7_LONG_BUDGETS.webglDeltaMax));
  }
  const steadySeries = (key, path, absoluteMax, relativeMax) => {
    const series = valid.map(path);
    const numeric = series.filter(finite);
    if (numeric.length < 4) {
      return { check: check(key, 'unavailable', { samples: numeric.length }, 4), stats: null };
    }
    const half = Math.floor(numeric.length / 2);
    const firstHalf = median(numeric.slice(0, half));
    const secondHalf = median(numeric.slice(half));
    const delta = secondHalf - firstHalf;
    const limit = Math.max(absoluteMax, Math.ceil(relativeMax * Math.max(1, firstHalf)));
    const detail = {
      baseline: numeric[0], firstHalfMedian: round(firstHalf, 3), secondHalfMedian: round(secondHalf, 3),
      last: numeric.at(-1), delta: round(delta, 3), limit, max: Math.max(...numeric), min: Math.min(...numeric),
    };
    return {
      check: check(key, delta <= limit ? 'pass' : 'fail', detail, limit),
      stats: detail,
    };
  };
  const listener = steadySeries('listeners-steady', (s) => s.listeners, 2, 0.05);
  const timers = steadySeries('timers-steady', (s) => (finite(s.activeIntervals) ? s.activeIntervals : 0) +
    (finite(s.activeTimeouts) ? s.activeTimeouts : 0), 2, 0.10);
  const rafs = steadySeries('raf-loops-steady', (s) => s.activeRafs, 2, 0.10);
  checks.push(listener.check, timers.check, rafs.check);
  const mainStates = valid.map((s) => s.mainRoamState).filter((s) => typeof s === 'string');
  const activeStates = new Set(['moving', 'dwelling']);
  const activeCount = mainStates.filter((state) => activeStates.has(state)).length;
  const pausedCount = mainStates.filter((state) => state === 'paused').length;
  const stoppedOrIdle = mainStates.filter((state) => state === 'stopped' || state === 'idle').length;
  const activeFraction = mainStates.length ? activeCount / mainStates.length : null;
  const turns = valid.map((s) => s.mainTurns).filter(finite);
  const turnDelta = turns.length ? Math.max(...turns) - Math.min(...turns) : null;
  const roamActiveOk = mainStates.length > 0 && stoppedOrIdle === 0 &&
    (activeFraction ?? 0) >= 0.9 && (turnDelta ?? 0) >= 100;
  checks.push(check('long-roam-active',
    mainStates.length === 0 ? 'unavailable' : roamActiveOk ? 'pass' : 'fail',
    {
      uniqueStates: [...new Set(mainStates)], activeCount, pausedCount, stoppedOrIdle,
      activeFraction: round(activeFraction, 4), turnsDelta: turnDelta, lastTurns: turns.at(-1) ?? null,
      note: '30 分钟应持续往返；短暂 paused 仅允许由宿主外部全屏抢焦点经 foregroundGuard 恢复导致，保留计数；stopped/idle 直接失败',
    },
    'moving/dwelling ≥90% 采样 + stopped/idle=0 + turnsDelta≥100'));
  const errors = Array.isArray(pageErrors) ? pageErrors : [];
  checks.push(check('page-errors', errors.length === 0 ? 'pass' : 'fail', errors.slice(0, 5), 0));
  const writeEval = evaluateWriteStats({
    writes: writeStats, durationMs, expectedWidth, expectedHeight, requireProductWrites: true,
  });
  checks.push(...writeEval.checks);
  return {
    status: overallStatus(checks), checks,
    summary: {
      samples: valid.length, durationMs: round(durationMs, 1),
      heap: { baselineMB: round(first.heapMB, 3), peakMB: round(heapPeak, 3), endMB: round(heaps.at(-1), 3), deltaMB: round(heapDelta, 3) },
      dom: { baseline: first.domNodes ?? null, peak: domPeak, delta: domDelta },
      webgl, listeners: listener.stats, timers: timers.stats, rafLoops: rafs.stats,
      rest: { baseline: baselineRest, uniqueCount: [...new Set(restHashes)].length },
      turnsDelta: turnDelta, finalTurns: turns.at(-1) ?? null,
      writeEval: { status: writeEval.status, avgHz: writeEval.avgHz, checks: writeEval.checks },
    },
  };
}

/** 资源预算：静止 30s vs 漫游 30s（每模型 2 轮），预算沿用 Task 3 冻结值。 */
export function evaluateTask7ResourceBudgets({ models, baselineByModel, candidateByModel }) {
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
    const values = (runs, key) => runs.map((run) => run?.[key]);
    const means = (runs, key) => {
      const list = values(runs, key);
      return list.every(finite) ? mean(list) : null;
    };
    const baseCpu = means(baseRuns, 'cpuAveragePct');
    const candCpu = means(candRuns, 'cpuAveragePct');
    if (baseCpu === null || candCpu === null) {
      push('cpu', 'unavailable', { baseline: baseCpu, candidate: candCpu }, FROZEN_RESOURCE_BUDGETS.cpuDeltaPpMax);
    } else {
      const delta = candCpu - baseCpu;
      push('cpu', delta <= FROZEN_RESOURCE_BUDGETS.cpuDeltaPpMax ? 'pass' : 'fail',
        { baselineMeanPct: round(baseCpu, 3), candidateMeanPct: round(candCpu, 3), deltaPp: round(delta, 3),
          baselineRuns: values(baseRuns, 'cpuAveragePct'), candidateRuns: values(candRuns, 'cpuAveragePct') },
        FROZEN_RESOURCE_BUDGETS.cpuDeltaPpMax);
    }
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
    const gpuUnavailable = [...baseRuns, ...candRuns].some((run) =>
      run?.gpuAvailable !== true || !finite(run?.gpuAveragePct));
    const baseGpu = means(baseRuns, 'gpuAveragePct');
    const candGpu = means(candRuns, 'gpuAveragePct');
    if (gpuUnavailable || baseGpu === null || candGpu === null) {
      push('gpu', 'unavailable', {
        baselineMeanPct: baseGpu, candidateMeanPct: candGpu,
        reasons: [...baseRuns, ...candRuns].map((run) => ({
          gpuAvailable: run?.gpuAvailable ?? false, gpuReason: run?.gpuReason ?? null,
        })),
      }, FROZEN_RESOURCE_BUDGETS.gpuDeltaPpMax);
    } else {
      const delta = candGpu - baseGpu;
      push('gpu', delta <= FROZEN_RESOURCE_BUDGETS.gpuDeltaPpMax ? 'pass' : 'fail',
        { baselineMeanPct: round(baseGpu, 3), candidateMeanPct: round(candGpu, 3), deltaPp: round(delta, 3) },
        FROZEN_RESOURCE_BUDGETS.gpuDeltaPpMax);
    }
    const intervalValues = [...baseRuns, ...candRuns].map((run) => run?.sampleIntervalP95Ms);
    if (intervalValues.some((value) => !finite(value))) {
      push('frame-interval', 'unavailable', intervalValues, FROZEN_RESOURCE_BUDGETS.frameIntervalP95MsMax);
    } else {
      const maxInterval = Math.max(...intervalValues);
      push('frame-interval', maxInterval <= FROZEN_RESOURCE_BUDGETS.frameIntervalP95MsMax ? 'pass' : 'fail',
        { maxP95Ms: round(maxInterval, 3), valuesMs: intervalValues.map((v) => round(v, 3)) },
        FROZEN_RESOURCE_BUDGETS.frameIntervalP95MsMax);
    }
    const baseRaf = means(baseRuns, 'rafP95AvgMs');
    const candRaf = means(candRuns, 'rafP95AvgMs');
    const rafLimit = baseRaf === null ? null
      : baseRaf * FROZEN_RESOURCE_BUDGETS.rafP95Factor + FROZEN_RESOURCE_BUDGETS.rafP95AddMs;
    if (baseRaf === null || candRaf === null) {
      push('raf-callback', 'unavailable', { baseline: baseRaf, candidate: candRaf }, null);
    } else {
      push('raf-callback', candRaf <= rafLimit ? 'pass' : 'fail',
        { baselineMeanP95Ms: round(baseRaf, 3), candidateMeanP95Ms: round(candRaf, 3),
          limitMs: round(rafLimit, 3), baselineRuns: values(baseRuns, 'rafP95AvgMs'),
          candidateRuns: values(candRuns, 'rafP95AvgMs') }, round(rafLimit, 3));
    }
    const baseHeap = means(baseRuns, 'heapPeakMB');
    const candHeap = means(candRuns, 'heapPeakMB');
    const heapLimit = baseHeap === null ? null : baseHeap + FROZEN_RESOURCE_BUDGETS.heapPeakAddMB;
    if (baseHeap === null || candHeap === null) {
      push('heap', 'unavailable', { baseline: baseHeap, candidate: candHeap }, null);
    } else {
      push('heap', candHeap <= heapLimit ? 'pass' : 'fail',
        { baselineMeanPeakMB: round(baseHeap, 3), candidateMeanPeakMB: round(candHeap, 3),
          limitMB: round(heapLimit, 3), baselineRuns: values(baseRuns, 'heapPeakMB'),
          candidateRuns: values(candRuns, 'heapPeakMB') }, round(heapLimit, 3));
    }
    const maxHz = TASK7_LONG_BUDGETS.writesPerSecondMax;
    const baseWrites = [...baseRuns, ...candRuns].map((run) => run?.productWrites);
    if (baseWrites.some((value) => !finite(value))) {
      push('setbounds', 'unavailable', baseWrites, maxHz);
    } else {
      const staticZero = baseRuns.every((run) => run.productWrites === 0);
      const candMoves = candRuns.every((run) => run.productWrites > 0);
      const rateOk = [...baseRuns, ...candRuns].every((run) =>
        finite(run.avgWritesHz) && run.avgWritesHz <= maxHz &&
        finite(run.maxWritesIn1s) && run.maxWritesIn1s <= maxHz);
      const sizeOk = [...baseRuns, ...candRuns].every((run) =>
        run.productWrites === 0 ||
        (Array.isArray(run.sizeKeys) && run.sizeKeys.length === 1 && run.sizeKeys[0] === '270x480'));
      const arbiterOk = [...baseRuns, ...candRuns].every((run) =>
        run.outsideArbiter === 0 && run.setPositionCount === 0);
      push('setbounds', staticZero && candMoves && rateOk && sizeOk && arbiterOk ? 'pass' : 'fail', {
        staticZero, candMoves, rateOk, sizeOk, arbiterOk,
        baselineRuns: baseRuns.map((r) => ({ productWrites: r.productWrites, avgHz: r.avgWritesHz,
          maxIn1s: r.maxWritesIn1s, sizeKeys: r.sizeKeys, outside: r.outsideArbiter })),
        candidateRuns: candRuns.map((r) => ({ productWrites: r.productWrites, avgHz: r.avgWritesHz,
          maxIn1s: r.maxWritesIn1s, sizeKeys: r.sizeKeys, outside: r.outsideArbiter })),
      }, { maxHz, expectedSize: '270x480', outsideArbiter: 0 });
    }
    const activeRuns = candRuns.every((run) =>
      finite(run.movingFraction) && run.movingFraction > 0.1 &&
      finite(run.appliedFramesDelta) && run.appliedFramesDelta > 0 &&
      ['moving', 'dwelling'].includes(run.roamState));
    push('roam-active', activeRuns ? 'pass' : 'fail', {
      movingFractions: values(candRuns, 'movingFraction'),
      appliedFramesDeltas: values(candRuns, 'appliedFramesDelta'),
      finalRoamStates: values(candRuns, 'roamState'),
    }, 'movingFraction>0.1, appliedFramesDelta>0, roamState moving/dwelling');
    details[model] = { modelChecks };
  }
  return { status: overallStatus(checks), checks, details };
}

export function summarizeCycleRecords(records, expected = 100) {
  const list = Array.isArray(records) ? records : [];
  const checks = [];
  const starts = list.filter((r) => r?.started === true).length;
  const stops = list.filter((r) => r?.stopped === true).length;
  const reversals = list.filter((r) => r?.reversalObserved === true).length;
  const failures = list.filter((r) => r?.ok !== true);
  checks.push(check('cycle-count', list.length >= expected ? 'pass' : 'fail', list.length, expected));
  checks.push(check('cycle-starts', starts >= expected ? 'pass' : 'fail', starts, expected));
  checks.push(check('cycle-stops', stops >= expected ? 'pass' : 'fail', stops, expected));
  checks.push(check('cycle-reversals', reversals >= Math.floor(expected / 5) ? 'pass' : 'fail',
    reversals, Math.floor(expected / 5)));
  checks.push(check('cycle-failures', failures.length === 0 ? 'pass' : 'fail',
    failures.slice(0, 5).map((r) => ({ index: r.index, error: r.error ?? null })), 0));
  const latencies = list.map((r) => r?.startLatencyMs).filter(finite);
  const stopLatencies = list.map((r) => r?.stopLatencyMs).filter(finite);
  return {
    status: overallStatus(checks), checks,
    summary: {
      total: list.length, starts, stops, reversals, failures: failures.length,
      maxStartLatencyMs: latencies.length ? round(Math.max(...latencies), 2) : null,
      maxStopLatencyMs: stopLatencies.length ? round(Math.max(...stopLatencies), 2) : null,
      movementIdsUnique: new Set(list.map((r) => r?.movementId).filter(Boolean)).size,
    },
  };
}

export function summarizeTakeoverRecords(records, expected = 20) {
  const list = Array.isArray(records) ? records : [];
  const checks = [];
  const counts = { drag: 0, throw: 0, click: 0 };
  for (const record of list) {
    if (record?.kind in counts) counts[record.kind] += 1;
  }
  const failures = list.filter((r) => r?.ok !== true);
  checks.push(check('takeover-count', list.length >= expected ? 'pass' : 'fail', list.length, expected));
  checks.push(check('takeover-kinds',
    counts.drag > 0 && counts.throw > 0 && counts.click > 0 ? 'pass' : 'fail', counts, '三类均覆盖'));
  checks.push(check('takeover-failures', failures.length === 0 ? 'pass' : 'fail',
    failures.slice(0, 5).map((r) => ({ index: r.index, kind: r.kind, error: r.error ?? null })), 0));
  const sizesOk = list.filter((r) => r?.sizeFixed === true).length;
  const aliveOk = list.filter((r) => r?.windowAlive === true).length;
  const roamStopped = list.filter((r) => r?.roamStopped === true).length;
  checks.push(check('takeover-size', sizesOk === list.length ? 'pass' : 'fail', sizesOk, list.length));
  checks.push(check('takeover-window-alive', aliveOk === list.length ? 'pass' : 'fail', aliveOk, list.length));
  checks.push(check('takeover-roam-stopped', roamStopped === list.length ? 'pass' : 'fail', roamStopped, list.length));
  const settle = list.map((r) => r?.settleMs).filter(finite);
  return {
    status: overallStatus(checks), checks,
    summary: {
      total: list.length, counts, failures: failures.length,
      maxSettleMs: settle.length ? round(Math.max(...settle), 2) : null,
      avgSettleMs: settle.length ? round(mean(settle), 2) : null,
    },
  };
}

export function summarizeCloseOpenRecords(records, expected = 10) {
  const list = Array.isArray(records) ? records : [];
  const checks = [];
  const failures = list.filter((r) => r?.ok !== true);
  const closeOpens = list.filter((r) => r?.kind === 'close-open').length;
  const swaps = list.filter((r) => r?.kind === 'model-swap').length;
  checks.push(check('closeopen-count', list.length >= expected ? 'pass' : 'fail', list.length, expected));
  checks.push(check('closeopen-kinds', closeOpens > 0 && swaps > 0 ? 'pass' : 'fail',
    { closeOpen: closeOpens, modelSwap: swaps }, '两类均覆盖'));
  checks.push(check('closeopen-failures', failures.length === 0 ? 'pass' : 'fail',
    failures.slice(0, 5).map((r) => ({ index: r.index, kind: r.kind, error: r.error ?? null })), 0));
  checks.push(check('closeopen-model-match',
    list.every((r) => r?.modelReady === true) ? 'pass' : 'fail',
    list.filter((r) => r?.modelReady === true).length, list.length));
  checks.push(check('closeopen-size',
    list.every((r) => r?.sizeFixed === true) ? 'pass' : 'fail',
    list.filter((r) => r?.sizeFixed === true).length, list.length));
  checks.push(check('closeopen-roam-resume',
    list.filter((r) => r?.roamResumed === true).length >= Math.ceil(expected / 2) ? 'pass' : 'fail',
    list.filter((r) => r?.roamResumed === true).length, Math.ceil(expected / 2)));
  return {
    status: overallStatus(checks), checks,
    summary: { total: list.length, closeOpen: closeOpens, modelSwap: swaps, failures: failures.length },
  };
}
