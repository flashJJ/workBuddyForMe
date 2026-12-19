/* global globalThis */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  analyzeLongRun, evaluateTask7ResourceBudgets, evaluateWriteStats,
  summarizeCloseOpenRecords, summarizeCycleRecords, summarizeTakeoverRecords,
} from './v78-task7-metrics.mjs';
import { task7MainPatch } from './v78-task7-probes.mjs';

const writeStats = (overrides = {}) => ({
  productCount: 300, setupCount: 1, minGapMs: 34, maxGapMs: 40, maxWritesIn1s: 29,
  outsideArbiter: 0, setPositionCount: 0, sizeKeys: { '270x480': 300 }, sources: { roam: 300 },
  ...overrides,
});

const resourceRun = (overrides = {}) => ({
  durationMs: 30000, cpuAvailable: true, cpuAveragePct: 12, gpuAvailable: true, gpuAveragePct: 8,
  gpuReason: null, scriptDurationMsPerSec: 20, rafP95AvgMs: 1.2, heapPeakMB: 180,
  sampleIntervalP95Ms: 33.5, productWrites: 0, avgWritesHz: 0, maxWritesIn1s: 0,
  sizeKeys: ['270x480'], outsideArbiter: 0, setPositionCount: 0,
  movingFraction: 0.45, appliedFramesDelta: 300, roamState: 'moving', ...overrides,
});

test('写窗统计：≤30Hz、固定尺寸、经仲裁者通过；超频/尺寸变化/旁路失败', () => {
  const ok = evaluateWriteStats({ writes: writeStats(), durationMs: 10000, requireProductWrites: true });
  assert.equal(ok.status, 'pass');
  assert.equal(ok.checks.find((c) => c.id === 'write-rate').status, 'pass');
  const tooFast = evaluateWriteStats({
    writes: writeStats({ maxWritesIn1s: 31 }), durationMs: 10000, requireProductWrites: true,
  });
  assert.equal(tooFast.status, 'fail');
  assert.equal(tooFast.checks.find((c) => c.id === 'write-rate').status, 'fail');
  const drifted = evaluateWriteStats({
    writes: writeStats({ sizeKeys: { '270x480': 200, '272x480': 100 } }), durationMs: 10000,
  });
  assert.equal(drifted.checks.find((c) => c.id === 'write-size').status, 'fail');
  const bypass = evaluateWriteStats({
    writes: writeStats({ outsideArbiter: 1 }), durationMs: 10000,
  });
  assert.equal(bypass.checks.find((c) => c.id === 'write-arbiter-only').status, 'fail');
});

test('资源预算：静止 vs 漫游通过；GPU 不可用为 unavailable；超限为 fail', () => {
  const base = [resourceRun(), resourceRun()];
  const cand = [resourceRun({
    cpuAveragePct: 18, gpuAveragePct: 11, scriptDurationMsPerSec: 26, heapPeakMB: 200,
    productWrites: 800, avgWritesHz: 26.6, maxWritesIn1s: 29,
  }), resourceRun({
    cpuAveragePct: 17, gpuAveragePct: 11, scriptDurationMsPerSec: 25, heapPeakMB: 198,
    productWrites: 780, avgWritesHz: 26, maxWritesIn1s: 28,
  })];
  const pass = evaluateTask7ResourceBudgets({ models: ['m'], baselineByModel: { m: base }, candidateByModel: { m: cand } });
  assert.equal(pass.status, 'pass');
  const gpuUnavailable = evaluateTask7ResourceBudgets({
    models: ['m'], baselineByModel: { m: base },
    candidateByModel: { m: [
      resourceRun({ gpuAvailable: false, gpuAveragePct: null, productWrites: 800, avgWritesHz: 26.6, maxWritesIn1s: 29 }),
      resourceRun({ gpuAvailable: false, gpuAveragePct: null, productWrites: 800, avgWritesHz: 26.6, maxWritesIn1s: 29 }),
    ] },
  });
  assert.equal(gpuUnavailable.status, 'unavailable');
  const over = evaluateTask7ResourceBudgets({
    models: ['m'], baselineByModel: { m: base },
    candidateByModel: { m: [resourceRun({ cpuAveragePct: 25, productWrites: 800 }), resourceRun({ cpuAveragePct: 25, productWrites: 800 })] },
  });
  assert.equal(over.status, 'fail');
  const missing = evaluateTask7ResourceBudgets({ models: ['m'], baselineByModel: { m: [base[0]] }, candidateByModel: { m: cand } });
  assert.equal(missing.status, 'unavailable');
});

test('长跑判定：资源增量/SIZE/REST/稳态通过；泄漏、尺寸漂移、REST 污染分别失败', () => {
  const samples = Array.from({ length: 8 }, (_, i) => ({
    alive: true, bounds: { x: 700 + i, y: 500, width: 271, height: 480 },
    heapMB: 150 + (i === 4 ? 20 : 2), domNodes: 300 + (i % 2),
    resources: { geometries: 10, textures: 12, programs: 8 },
    listeners: 20 + (i % 2), activeIntervals: 3, activeTimeouts: 1, activeRafs: 2,
    restHash: 'rest-ok', mainRoamState: i === 7 ? 'dwelling' : 'moving', mainTurns: i * 200,
  }));
  const ok = analyzeLongRun({
    samples, durationMs: 1800000, writeStats: writeStats({ productCount: 40000, maxWritesIn1s: 29 }),
  });
  assert.equal(ok.status, 'pass');
  const leak = analyzeLongRun({
    samples: samples.map((s, i) => ({ ...s, listeners: 20 + i * 5, heapMB: 150 + i * 15 })),
    durationMs: 1800000, writeStats: writeStats({ productCount: 40000 }),
  });
  assert.equal(leak.status, 'fail');
  assert.equal(leak.checks.find((c) => c.id === 'listeners-steady').status, 'fail');
  assert.equal(leak.checks.find((c) => c.id === 'long-heap-delta').status, 'fail');
  const drift = analyzeLongRun({
    samples: samples.map((s, i) => ({ ...s, bounds: { x: 700, y: 500, width: 271 + i, height: 480 } })),
    durationMs: 1800000, writeStats: writeStats({ productCount: 40000 }),
  });
  assert.equal(drift.checks.find((c) => c.id === 'window-size-stable').status, 'fail');
  const polluted = analyzeLongRun({
    samples: samples.map((s, i) => ({ ...s, restHash: i > 3 ? 'rest-leaked' : 'rest-ok' })),
    durationMs: 1800000, writeStats: writeStats({ productCount: 40000 }),
  });
  assert.equal(polluted.checks.find((c) => c.id === 'rest-unpolluted').status, 'fail');
  const pageErrors = analyzeLongRun({
    samples, durationMs: 1800000, writeStats: writeStats({ productCount: 40000 }), pageErrors: ['boom'],
  });
  assert.equal(pageErrors.checks.find((c) => c.id === 'page-errors').status, 'fail');
});

test('起停/反向、接管、关开换模型汇总：不足与失败样本保留判 fail', () => {
  const cycles = Array.from({ length: 100 }, (_, i) => ({
    index: i + 1, started: true, stopped: true, reversalObserved: i % 5 === 0,
    ok: true, movementId: `m-${i}`, startLatencyMs: 50, stopLatencyMs: 10,
  }));
  const cycleSummary = summarizeCycleRecords(cycles, 100);
  assert.equal(cycleSummary.status, 'pass');
  assert.equal(cycleSummary.summary.reversals, 20);
  const cycleFail = summarizeCycleRecords(cycles.slice(0, 99).concat([{ ...cycles[99], ok: false, error: 'x' }]), 100);
  assert.equal(cycleFail.status, 'fail');

  const takeovers = Array.from({ length: 20 }, (_, i) => ({
    index: i + 1, kind: i < 8 ? 'drag' : i < 14 ? 'throw' : 'click',
    ok: true, sizeFixed: true, windowAlive: true, roamStopped: true, settleMs: 100,
  }));
  const takeoverSummary = summarizeTakeoverRecords(takeovers, 20);
  assert.equal(takeoverSummary.status, 'pass');
  assert.equal(takeoverSummary.summary.counts.throw, 6);
  assert.equal(summarizeTakeoverRecords(takeovers.slice(0, 19), 20).status, 'fail');

  const closeOpen = Array.from({ length: 10 }, (_, i) => ({
    index: i + 1, kind: i % 2 === 0 ? 'close-open' : 'model-swap',
    ok: true, modelReady: true, sizeFixed: true, roamResumed: true,
  }));
  assert.equal(summarizeCloseOpenRecords(closeOpen, 10).status, 'pass');
  assert.equal(summarizeCloseOpenRecords(closeOpen.map((r, i) => (i === 0 ? { ...r, modelReady: false } : r)), 10).status, 'fail');
});

test('v7.9 波次 0：task7MainPatch 按窗口身份单列 overlay 写窗，pet 统计与 rawStats 分离', () => {
  class FakeBrowserWindow {
    constructor(title, url = '') {
      this.title = title;
      this.url = url;
      this.bounds = { x: 0, y: 0, width: 270, height: 480 };
      this.webContents = { getURL: () => this.url };
    }
    getTitle() { return this.title; }
    getBounds() { return { ...this.bounds }; }
    setBounds(bounds) { this.bounds = { ...this.bounds, ...bounds }; }
    setPosition(x, y) { this.bounds = { ...this.bounds, x, y }; }
  }
  const electron = {
    BrowserWindow: FakeBrowserWindow,
    powerMonitor: { on() {}, emit() {} },
    screen: { getPrimaryDisplay: () => ({ scaleFactor: 1.5 }) },
  };
  globalThis.__wbfmT7 = undefined;
  assert.equal(task7MainPatch(electron, Date.now()), true);
  const pet = new FakeBrowserWindow('WorkBuddy Pet');
  const overlay = new FakeBrowserWindow('Target Highlight');
  const overlayByUrl = new FakeBrowserWindow(
    'Other',
    'data:text/html;charset=utf-8,%3Ctitle%3ETarget%20Highlight%3C%2Ftitle%3E',
  );
  overlayByUrl.bounds = { x: 0, y: 0, width: 800, height: 600 };
  const t = globalThis.__wbfmT7;
  t.setCapture({ captureWrites: true });
  pet.setBounds({ x: 100, y: 200, width: 270, height: 480 });
  overlay.setBounds({ x: 0, y: 0, width: 1707, height: 1067 });
  overlayByUrl.setPosition(0, 0);
  const snap = t.snapshot();
  assert.equal(snap.productCount, 1);
  assert.equal(snap.outsideArbiter, 1);
  assert.equal(snap.setPositionCount, 0);
  assert.equal(snap.overlayCount, 2);
  assert.equal(snap.overlaySetPositionCount, 1);
  assert.equal(snap.overlayWrites.length, 2);
  assert.equal(snap.overlayWrites.every((w) => w.source === 'overlay' && w.arbiter === false), true);
  assert.equal(t.writesSnapshot().length, 1);
  assert.equal(t.writesSnapshot()[0].width, 270);
  assert.equal(t.overlayWritesSnapshot().length, 2);
  assert.equal(snap.rawStats.productCount, 3);
  assert.equal(snap.rawStats.outsideArbiter, 3);
  assert.equal(snap.rawStats.setPositionCount, 1);
  assert.equal(snap.rawStats.sizeKeys['270x480'], 1);
  assert.equal(snap.rawStats.sizeKeys['1707x1067'], 1);
  assert.equal(snap.rawStats.sizeKeys['800x600'], 1);
  assert.equal(snap.rawStats.sources.unknown, 3);
  assert.equal(snap.rawStats.overlayCount, 2);
  t.reset();
  const reset = t.snapshot();
  assert.equal(reset.productCount, 0);
  assert.equal(reset.overlayCount, 0);
  assert.equal(reset.rawStats.productCount, 0);
  assert.equal(t.overlayWritesSnapshot().length, 0);
  delete globalThis.__wbfmT7;
});
