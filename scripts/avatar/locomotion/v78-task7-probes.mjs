/**
 * v7.8 Task 7 真机工装：页面内探针与主进程只读/注入补丁（由 suite 通过 evaluate 注入）。
 * 页面探针只统计定时器/rAF/错误与读取现有 __vrmDebugAll 只读快照，不改产品逻辑。
 */

/** 页面初始化脚本：统计活动 timeout/interval/rAF 与未捕获错误（仅工装页面）。 */
export function task7PageProbeInit() {
  if (window.__t7PageProbe?.installed) return;
  const probe = {
    installed: true, installedAt: performance.now(),
    timeouts: new Map(), intervals: new Map(), rafs: new Map(), errors: [],
  };
  window.__t7PageProbe = probe;
  const nativeSetTimeout = window.setTimeout.bind(window);
  const nativeClearTimeout = window.clearTimeout.bind(window);
  const nativeSetInterval = window.setInterval.bind(window);
  const nativeClearInterval = window.clearInterval.bind(window);
  const nativeRaf = window.requestAnimationFrame.bind(window);
  const nativeCancelRaf = window.cancelAnimationFrame.bind(window);
  window.setTimeout = function patchedSetTimeout(fn, delay, ...args) {
    let id = null;
    const wrapped = typeof fn === 'function'
      ? function patchedTimeoutCallback(...callArgs) {
        if (id !== null) probe.timeouts.delete(id);
        return fn.apply(this, callArgs);
      }
      : fn;
    id = nativeSetTimeout(wrapped, delay, ...args);
    probe.timeouts.set(id, { delay: Number(delay) || 0, createdAt: performance.now() });
    return id;
  };
  window.clearTimeout = function patchedClearTimeout(id) {
    probe.timeouts.delete(id);
    return nativeClearTimeout(id);
  };
  window.setInterval = function patchedSetInterval(fn, delay, ...args) {
    const id = nativeSetInterval(fn, delay, ...args);
    probe.intervals.set(id, { delay: Number(delay) || 0, createdAt: performance.now() });
    return id;
  };
  window.clearInterval = function patchedClearInterval(id) {
    probe.intervals.delete(id);
    return nativeClearInterval(id);
  };
  window.requestAnimationFrame = function patchedRaf(cb) {
    let id = null;
    id = nativeRaf((time) => {
      if (id !== null) probe.rafs.delete(id);
      return cb(time);
    });
    probe.rafs.set(id, performance.now());
    return id;
  };
  window.cancelAnimationFrame = function patchedCancelRaf(id) {
    probe.rafs.delete(id);
    return nativeCancelRaf(id);
  };
  window.addEventListener('error', (event) => {
    if (probe.errors.length < 30) {
      probe.errors.push({ kind: 'error', message: String(event?.message ?? '').slice(0, 240) });
    }
  });
  window.addEventListener('unhandledrejection', (event) => {
    if (probe.errors.length < 30) {
      probe.errors.push({
        kind: 'rejection',
        message: String(event?.reason?.message ?? event?.reason ?? '').slice(0, 240),
      });
    }
  });
  probe.snapshot = () => {
    let shortIntervals = 0;
    let longIntervals = 0;
    for (const item of probe.intervals.values()) {
      if (item.delay < 200) shortIntervals += 1;
      else longIntervals += 1;
    }
    return {
      activeTimeouts: probe.timeouts.size,
      activeIntervals: probe.intervals.size,
      activeRafs: probe.rafs.size,
      shortIntervals,
      longIntervals,
      errors: probe.errors.slice(0, 20),
    };
  };
}

export function task7ReadyInPage() {
  const probes = window.__vrmDebugAll ?? [];
  const probe = probes[0] ?? null;
  const humanoid = probe?.vrm?.humanoid ?? null;
  let roaming = null;
  try { roaming = probe?.controller?.roamingDebug ?? null; } catch { roaming = null; }
  let state = null;
  try { state = typeof probe?.state === 'function' ? probe.state() : null; } catch { state = null; }
  return {
    probeAvailable: Boolean(probe),
    ready: Boolean(probe?.vrm?.scene && probe.vrm.scene.scale?.x > 0),
    rig: probe?.controller?.rig ?? null,
    metaVersion: probe?.vrm?.meta?.metaVersion ?? null,
    roamingLayerReady: roaming?.ready === true,
    host: Array.isArray(state?.host) ? state.host : null,
    bones: {
      hips: Boolean(humanoid?.getNormalizedBoneNode?.('hips')),
      feet: Boolean(humanoid?.getNormalizedBoneNode?.('leftFoot') &&
        humanoid?.getNormalizedBoneNode?.('rightFoot')),
    },
  };
}

export function readPetSnapshotInPage() {
  const probes = window.__vrmDebugAll ?? [];
  const probe = probes[0] ?? null;
  const controller = probe?.controller ?? null;
  let spatial = null;
  let state = null;
  let resources = null;
  let roaming = null;
  try { spatial = typeof probe?.spatialDebug === 'function' ? probe.spatialDebug() : null; } catch { spatial = null; }
  try { state = typeof probe?.state === 'function' ? probe.state() : null; } catch { state = null; }
  try { resources = typeof probe?.resources === 'function' ? probe.resources() : null; } catch { resources = null; }
  try { roaming = controller?.roamingDebug ?? null; } catch { roaming = null; }
  const memoryRaw = performance.memory;
  const memory = memoryRaw ? {
    usedJSHeapSize: memoryRaw.usedJSHeapSize,
    totalJSHeapSize: memoryRaw.totalJSHeapSize,
    jsHeapSizeLimit: memoryRaw.jsHeapSizeLimit,
  } : null;
  const pageProbe = window.__t7PageProbe?.snapshot?.() ?? null;
  return {
    probeAvailable: Boolean(probe),
    rig: controller?.rig ?? null,
    metaVersion: probe?.vrm?.meta?.metaVersion ?? null,
    spatial,
    restHash: spatial?.rest?.hash ?? null,
    rest: spatial?.rest ?? null,
    state: state ? {
      host: state.host ?? null, scale: state.scale ?? null, pos: state.pos ?? null,
      frames: state.frames ?? null, faceAway: state.faceAway ?? null,
      phase: state.phase ?? null, holding: state.holding ?? null,
      scriptMotion: state.scriptMotion ?? null, seat: state.seat ?? null,
    } : null,
    resources,
    roaming,
    memory,
    domNodes: document.getElementsByTagName('*').length,
    pageProbe,
    inner: [window.innerWidth, window.innerHeight],
  };
}

/**
 * 30s 帧间隔/堆/状态采样：按 controller.frameDebug.frame 去重取真实渲染帧间隔；
 * rAF 回调耗时由 Task3 rAF 探针另行统计。
 */
export async function runTask7FrameWindowInPage({ durationMs, sampleEveryMs = 500 }) {
  const probe = (window.__vrmDebugAll ?? [])[0] ?? null;
  const controller = probe?.controller ?? null;
  const start = performance.now();
  let lastFrame = Number.isFinite(controller?.frameDebug?.frame) ? controller.frameDebug.frame : null;
  let lastFrameAt = null;
  const intervals = [];
  let rafTicks = 0;
  const heaps = [];
  const states = [];
  let lastHeapSample = -Infinity;
  let lastStateSample = -Infinity;
  await new Promise((resolve) => {
    const tick = (now) => {
      rafTicks += 1;
      const frame = Number.isFinite(controller?.frameDebug?.frame) ? controller.frameDebug.frame : null;
      if (frame !== null && lastFrame !== null && frame !== lastFrame) {
        if (lastFrameAt !== null) intervals.push(now - lastFrameAt);
        lastFrameAt = now;
        lastFrame = frame;
      }
      const elapsed = now - start;
      if (elapsed - lastHeapSample >= sampleEveryMs) {
        lastHeapSample = elapsed;
        if (performance.memory) heaps.push(performance.memory.usedJSHeapSize);
      }
      if (elapsed - lastStateSample >= sampleEveryMs) {
        lastStateSample = elapsed;
        let roaming = null;
        try { roaming = controller?.roamingDebug ?? null; } catch { roaming = null; }
        states.push({
          atMs: Math.round(elapsed),
          roaming: roaming ? {
            ready: roaming.ready, moving: roaming.moving, settling: roaming.settling,
            appliedFrames: roaming.appliedFrames, speed: roaming.speed, phase: roaming.phase,
          } : null,
        });
      }
      if (elapsed >= durationMs) resolve();
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const elapsed = performance.now() - start;
  const sorted = [...intervals].sort((a, b) => a - b);
  const pct = (p) => sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))] : null;
  const heapsMB = heaps.map((bytes) => bytes / 1024 / 1024);
  return {
    elapsedMs: Math.round(elapsed), durationMs,
    rafTicks, renderedFrames: intervals.length + 1,
    frameIntervalSamples: intervals.length,
    frameP50Ms: pct(0.5), frameP95Ms: pct(0.95), frameMaxMs: sorted.length ? sorted[sorted.length - 1] : null,
    fps: intervals.length ? intervals.length / (elapsed / 1000) : null,
    heapStartMB: heapsMB[0] ?? null,
    heapPeakMB: heapsMB.length ? Math.max(...heapsMB) : null,
    heapEndMB: heapsMB.at(-1) ?? null,
    states,
  };
}

/**
 * 主进程补丁：记录所有 BrowserWindow.setBounds/setPosition 调用（生产写入 vs 工装 setup），
 * 统计间隔/1s 滚动最大次数/尺寸/调用栈来源；提供 setupBounds/powerMonitor 注入辅助。
 * 必须在打开桌宠窗之前安装。
 */
export function task7MainPatch(electron, epoch) {
  if (globalThis.__wbfmT7?.installed) return true;
  const { BrowserWindow, powerMonitor, screen } = electron;
  const initialDisplay = (() => {
    try { return screen.getPrimaryDisplay().scaleFactor; } catch { return null; }
  })();
  const state = {
    installed: true, epoch: Number.isFinite(epoch) ? epoch : Date.now(),
    captureStacks: true, captureWrites: false, setupDepth: 0,
    productCount: 0, setupCount: 0, setPositionCount: 0, outsideArbiter: 0,
    minGapMs: null, maxGapMs: null, maxWritesIn1s: 0, lastProductAt: null, recent: [],
    sizeKeys: {}, sources: {}, perSecond: {}, firstAt: null, lastAt: null,
    writes: [], primaryScaleFactor: initialDisplay,
    // v7.9 Task 6 全屏目标高亮 overlay：按窗口身份单列，不计入 pet 仲裁统计（rawStats 保留总和）
    overlayCount: 0, overlaySetPositionCount: 0, overlayWrites: [], overlaySizeKeys: {},
  };
  const proto = BrowserWindow.prototype;
  const originalSetBounds = proto.setBounds;
  const originalSetPosition = proto.setPosition;
  const isOverlayWindow = (win) => {
    try {
      if (typeof win?.getTitle === 'function' && win.getTitle() === 'Target Highlight') return true;
      const url = win?.webContents?.getURL?.();
      return typeof url === 'string' && url.startsWith('data:text/html') && url.includes('Target%20Highlight');
    } catch {
      return false;
    }
  };
  const recordOverlayWrite = (kind, payload, stack) => {
    state.overlayCount += 1;
    if (kind === 'setPosition') state.overlaySetPositionCount += 1;
    const sizeKey = `${payload.width}x${payload.height}`;
    state.overlaySizeKeys[sizeKey] = (state.overlaySizeKeys[sizeKey] ?? 0) + 1;
    if (state.overlayWrites.length < 1000) {
      state.overlayWrites.push({
        t: Date.now(), kind, x: payload.x, y: payload.y, width: payload.width, height: payload.height,
        source: 'overlay', arbiter: false,
        stackTop: stack ? stack.split('\n').slice(1, 4).map((line) => line.trim().slice(0, 180)) : [],
      });
    }
  };
  const classify = (stack) => {
    let source = 'unknown';
    if (stack.includes('PetRoamingController')) source = 'roam';
    else if (stack.includes('PetDragController')) source = 'drag';
    else if (stack.includes('PetThrowController')) source = 'throw';
    else if (stack.includes('PetSitController')) source = 'sit';
    const arbiter = /PetWindowMotionArbiter|applyWrite/.test(stack);
    if (source === 'unknown' && arbiter) source = 'arbiter-coalesced';
    return { source, arbiter };
  };
  const recordProductWrite = (kind, payload, stack) => {
    const now = Date.now();
    if (state.firstAt === null) state.firstAt = now;
    state.lastAt = now;
    if (state.lastProductAt !== null) {
      const gap = now - state.lastProductAt;
      state.minGapMs = state.minGapMs === null ? gap : Math.min(state.minGapMs, gap);
      state.maxGapMs = state.maxGapMs === null ? gap : Math.max(state.maxGapMs, gap);
    }
    state.lastProductAt = now;
    state.recent.push(now);
    while (state.recent.length && state.recent[0] < now - 1000) state.recent.shift();
    state.maxWritesIn1s = Math.max(state.maxWritesIn1s, state.recent.length);
    const sec = Math.floor((now - state.epoch) / 1000);
    state.perSecond[sec] = (state.perSecond[sec] ?? 0) + 1;
    const { source, arbiter } = classify(stack);
    state.sources[source] = (state.sources[source] ?? 0) + 1;
    if (!arbiter) state.outsideArbiter += 1;
    const sizeKey = `${payload.width}x${payload.height}`;
    state.sizeKeys[sizeKey] = (state.sizeKeys[sizeKey] ?? 0) + 1;
    if (state.captureWrites && state.writes.length < 50000) {
      state.writes.push({
        t: now, kind, x: payload.x, y: payload.y, width: payload.width, height: payload.height,
        source, arbiter, stackTop: stack.split('\n').slice(1, 4).map((line) => line.trim().slice(0, 180)),
      });
    }
  };
  proto.setBounds = function patchedSetBounds(bounds) {
    if (globalThis.__wbfmT7?.setupDepth > 0) {
      globalThis.__wbfmT7.setupCount += 1;
      return originalSetBounds.call(this, bounds);
    }
    const stack = state.captureStacks ? (new Error().stack ?? '') : '';
    if (isOverlayWindow(this)) {
      recordOverlayWrite('setBounds', bounds ?? {}, stack);
    } else {
      recordProductWrite('setBounds', bounds ?? {}, stack);
      state.productCount += 1;
    }
    return originalSetBounds.call(this, bounds);
  };
  proto.setPosition = function patchedSetPosition(x, y) {
    if (globalThis.__wbfmT7?.setupDepth > 0) {
      globalThis.__wbfmT7.setupCount += 1;
      return originalSetPosition.call(this, x, y);
    }
    const b = typeof this.getBounds === 'function' ? this.getBounds() : { width: 0, height: 0 };
    const stack = state.captureStacks ? (new Error().stack ?? '') : '';
    if (isOverlayWindow(this)) {
      recordOverlayWrite('setPosition', { x, y, width: b.width, height: b.height }, stack);
    } else {
      state.setPositionCount += 1;
      recordProductWrite('setPosition', { x, y, width: b.width, height: b.height }, stack);
      state.productCount += 1;
    }
    return originalSetPosition.call(this, x, y);
  };
  state.snapshot = () => {
    const rawSources = { ...state.sources };
    if (state.overlayCount > 0) rawSources.unknown = (rawSources.unknown ?? 0) + state.overlayCount;
    const rawSizeKeys = { ...state.sizeKeys };
    for (const [key, count] of Object.entries(state.overlaySizeKeys)) {
      rawSizeKeys[key] = (rawSizeKeys[key] ?? 0) + count;
    }
    return {
      installed: true, epoch: state.epoch, now: Date.now(),
      productCount: state.productCount, setupCount: state.setupCount,
      setPositionCount: state.setPositionCount, outsideArbiter: state.outsideArbiter,
      minGapMs: state.minGapMs, maxGapMs: state.maxGapMs, maxWritesIn1s: state.maxWritesIn1s,
      sizeKeys: { ...state.sizeKeys }, sources: { ...state.sources },
      perSecond: { ...state.perSecond }, firstAt: state.firstAt, lastAt: state.lastAt,
      primaryScaleFactor: state.primaryScaleFactor,
      // v7.9 波次 0：overlay 窗口写单列，pet 统计不再混入全屏目标框；rawStats 保留两者总和
      overlayCount: state.overlayCount,
      overlaySetPositionCount: state.overlaySetPositionCount,
      overlayWrites: state.overlayWrites.map((row) => ({ ...row })),
      rawStats: {
        productCount: state.productCount + state.overlayCount,
        setupCount: state.setupCount,
        setPositionCount: state.setPositionCount + state.overlaySetPositionCount,
        outsideArbiter: state.outsideArbiter + state.overlayCount,
        sizeKeys: rawSizeKeys,
        sources: rawSources,
        overlayCount: state.overlayCount,
        overlaySetPositionCount: state.overlaySetPositionCount,
      },
    };
  };
  state.reset = () => {
    state.productCount = 0; state.setupCount = 0; state.setPositionCount = 0;
    state.outsideArbiter = 0; state.minGapMs = null; state.maxGapMs = null;
    state.maxWritesIn1s = 0; state.lastProductAt = null; state.recent = [];
    state.sizeKeys = {}; state.sources = {}; state.perSecond = {};
    state.firstAt = null; state.lastAt = null; state.writes = [];
    state.overlayCount = 0; state.overlaySetPositionCount = 0; state.overlayWrites = []; state.overlaySizeKeys = {};
  };
  state.setCapture = (options = {}) => {
    if (typeof options.captureStacks === 'boolean') state.captureStacks = options.captureStacks;
    if (typeof options.captureWrites === 'boolean') state.captureWrites = options.captureWrites;
    return { captureStacks: state.captureStacks, captureWrites: state.captureWrites };
  };
  state.setupBounds = (win, bounds) => {
    if (!win || win.isDestroyed?.()) return false;
    state.setupDepth += 1;
    try { originalSetBounds.call(win, bounds); return true; } finally { state.setupDepth -= 1; }
  };
  state.writesSnapshot = (sinceMs = null, untilMs = null) => state.writes.filter((row) =>
    (sinceMs === null || row.t >= sinceMs) && (untilMs === null || row.t <= untilMs));
  state.overlayWritesSnapshot = (sinceMs = null, untilMs = null) => state.overlayWrites.filter((row) =>
    (sinceMs === null || row.t >= sinceMs) && (untilMs === null || row.t <= untilMs));
  state.emitPower = (channel) => {
    try { powerMonitor.emit(channel); return true; } catch (error) { return String(error?.message ?? error); }
  };
  globalThis.__wbfmT7 = state;

  // 主进程只读快照（含 PetManager 快照；仅 WBFM_T7=1 时 manager 被挂出）
  const safe = (fn) => {
    try { return fn(); } catch (error) { return { error: String(error?.message ?? error) }; }
  };
  globalThis.__wbfmT7.describe = () => {
    const pm = globalThis.__wbfmPetManager ?? null;
    const windows = BrowserWindow.getAllWindows().map((win) => ({
      id: win.id, url: safe(() => win.webContents.getURL()),
      bounds: safe(() => win.getBounds()), visible: safe(() => win.isVisible()),
      destroyed: safe(() => win.isDestroyed()), alwaysOnTop: safe(() => win.isAlwaysOnTop()),
      focused: safe(() => win.isFocused()), fullscreen: safe(() => win.isFullScreen()),
      hwnd: safe(() => {
        const buf = win.getNativeWindowHandle();
        return buf.length >= 8 ? Number(buf.readBigUInt64LE(0)) : buf.readUInt32LE(0);
      }),
    }));
    const petWindow = windows.find((w) => typeof w.url === 'string' && w.url.includes('/pet')) ?? null;
    return {
      hasManager: Boolean(pm),
      windows,
      petWindow,
      petBounds: petWindow?.bounds ?? null,
      manager: pm ? {
        isOpen: safe(() => pm.isOpen()),
        modelId: safe(() => pm.modelId),
        bounds: safe(() => pm.getBounds()),
        rig: safe(() => pm.getRig()),
        roaming: safe(() => pm.getRoamingSnapshot()),
        roam: safe(() => pm.getRoamSnapshot()),
        motion: safe(() => pm.getMotionSnapshot()),
        supervisorDebug: safe(() => ({
          armed: pm.roamSupervisor?.armed ?? null,
          pausedByUser: pm.roamSupervisor?.pausedByUser ?? null,
          gate: pm.roamSupervisor?.gate ?? null,
          syncing: pm.roamSupervisor?.syncing ?? null,
          pendingSync: pm.roamSupervisor?.pendingSync ?? null,
          hasTimer: pm.roamSupervisor?.timer !== null && pm.roamSupervisor?.timer !== undefined,
          signals: pm.roamSupervisor?.deps?.signals?.read?.() ?? null,
          graceMs: pm.roamSupervisor?.graceMs ?? null,
        })),
      } : null,
      stats: safe(() => state.snapshot()),
      writes: state.captureWrites ? safe(() => state.writesSnapshot()) : null,
    };
  };
  return true;
}
