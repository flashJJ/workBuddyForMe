#!/usr/bin/env node
/**
 * v7.8 Task 3 真机采样工装（隔离 dev/CDP，只读测量 + 虚拟外部路径）：
 * - 每 controller tick 取 elapsedTime 差（≤0.1s），虚拟路径与候选 workbench 同步同 tick 命令；
 * - 每采样仍调用主进程 window.wbfm.pet.getSpatialContext() 记录真实窗口字段；
 * - 虚拟路径写入 originDIP.x/z，明确不是真实 setBounds / Task 4-7 证据；
 * - 原始脱敏 JSON 写系统临时目录，仓内仅留汇总。
 */
import { mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { findOptionalUniqueWindow, listWindowIdentities } from '../cdp-window-identity.mjs';
import { sanitizeSamplerText } from './idle-presence-sample.mjs';
import { readV78CapabilityInPage } from './v78-locomotion-sample.mjs';
import {
  buildTask3Sample, computeRunMetrics, validateTask3Series,
} from './locomotion/v78-task3-metrics.mjs';
import {
  getScenario, scenarioCommand, scenarioCommandSwitchSeconds,
} from './locomotion/v78-task3-path.mjs';
import { startElectronCounters } from './locomotion/v78-task3-resource.mjs';
import { FROZEN_T3_MODELS } from './locomotion/v78-task3-decide.mjs';

export const TASK3_RAW_SCHEMA = '7.8-task3-raw-v1';
export const TASK3_RUN_SCHEMA = '7.8-task3-run-summary-v1';

const finite = (value) => typeof value === 'number' && Number.isFinite(value);
const round = (value, digits = 5) => finite(value) ? Number(value.toFixed(digits)) : null;
const percentile = (values, p) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))];
};

/** 页面内主采样：候选用 manualStep 与虚拟路径同 tick；baseline 不启动 workbench。 */
export async function runTask3SamplingInPage({
  actor, mode, segments, durationSeconds, maxDtSeconds, renderMode = 'default',
}) {
  const probes = window.__vrmDebugAll ?? [];
  const probe = probes[actor] ?? null;
  if (!probe?.vrm) throw new Error(`缺少 probe[${actor}] 或 VRM`);
  const { vrm, three: THREE, controller, camera } = probe;
  const scene = vrm.scene;
  const humanoid = vrm.humanoid;
  const node = (name) => humanoid?.getNormalizedBoneNode?.(name) ?? null;
  const nodes = {
    root: node('hips'), hips: node('hips'),
    leftKnee: node('leftLowerLeg'), rightKnee: node('rightLowerLeg'),
    leftAnkle: node('leftFoot'), rightAnkle: node('rightFoot'),
    leftToe: node('leftToes'), rightToe: node('rightToes'),
    leftFoot: node('leftFoot'), rightFoot: node('rightFoot'),
  };
  scene.updateMatrixWorld(true);
  const state = typeof probe.state === 'function' ? probe.state() : null;
  const host = Array.isArray(state?.host) && state.host[0] > 0 && state.host[1] > 0
    ? [state.host[0], state.host[1]] : [window.innerWidth, window.innerHeight];
  const box = new THREE.Box3().setFromObject(scene);
  const worldHeight = box.max.y - box.min.y;
  const pA = new THREE.Vector3(0, box.min.y, 0).project(camera);
  const pB = new THREE.Vector3(0, box.max.y, 0).project(camera);
  const modelHeightDIP = Math.abs(pB.y - pA.y) * host[1] / 2;
  const pixelsPerWorldUnit = worldHeight > 0 && modelHeightDIP > 0 ? modelHeightDIP / worldHeight : null;
  const dipToMeters = pixelsPerWorldUnit ? 1 / pixelsPerWorldUnit : null;
  const analyticDipToMeters = host[1] / (2 * Math.abs(camera.position.z) *
    Math.tan((camera.fov * Math.PI / 180) / 2));
  const worldPos = (name) => {
    const target = node(name);
    if (!target) return null;
    return target.getWorldPosition(new THREE.Vector3());
  };
  const legOf = (side) => {
    const upper = worldPos(`${side}UpperLeg`), knee = worldPos(`${side}LowerLeg`), foot = worldPos(`${side}Foot`);
    return upper && knee && foot ? upper.distanceTo(knee) + knee.distanceTo(foot) : null;
  };
  const legLengthLeft = legOf('left'), legLengthRight = legOf('right');
  const legLength = legLengthLeft !== null && legLengthRight !== null
    ? (legLengthLeft + legLengthRight) / 2 : (legLengthLeft ?? legLengthRight ?? null);
  // 虚拟路径初始朝向：对齐模型 canonical forward 在 sample 世界坐标中的朝向，
  // 否则 scene 旋转（朝向相机 π）会让外部路径与模型前进方向相反、滑移翻倍。
  const lfW = worldPos('leftFoot'), rfW = worldPos('rightFoot');
  const leftAxisStage = lfW && rfW ? lfW.clone().sub(rfW) : null;
  if (leftAxisStage) leftAxisStage.y = 0;
  if (leftAxisStage && leftAxisStage.lengthSq() > 1e-10) leftAxisStage.normalize();
  const toeNodes = [node('leftToes'), node('rightToes')].filter(Boolean);
  const forwardStage = new THREE.Vector3();
  if (lfW && rfW && toeNodes.length > 0) {
    const toeMid = toeNodes.reduce((sum, n) => sum.add(n.getWorldPosition(new THREE.Vector3())),
      new THREE.Vector3()).multiplyScalar(1 / toeNodes.length);
    forwardStage.copy(toeMid).sub(new THREE.Vector3().addVectors(lfW, rfW).multiplyScalar(0.5));
  } else if (lfW && rfW) {
    const lkW = worldPos('leftLowerLeg'), rkW = worldPos('rightLowerLeg');
    if (lkW && rkW) {
      forwardStage.copy(new THREE.Vector3().addVectors(lkW, rkW).multiplyScalar(0.5))
        .sub(new THREE.Vector3().addVectors(lfW, rfW).multiplyScalar(0.5));
    }
  }
  forwardStage.y = 0;
  if (leftAxisStage) forwardStage.addScaledVector(leftAxisStage, -forwardStage.dot(leftAxisStage));
  if (forwardStage.lengthSq() < 1e-10) forwardStage.set(0, 0, 1);
  forwardStage.normalize();
  const sceneWorldQ = scene.getWorldQuaternion(new THREE.Quaternion());
  const sceneInvQ = sceneWorldQ.clone().invert();
  const forwardSample = forwardStage.clone().applyQuaternion(sceneInvQ);
  forwardSample.y = 0;
  if (forwardSample.lengthSq() < 1e-10) forwardSample.set(0, 0, -1);
  forwardSample.normalize();
  const initialPathYawRad = Math.atan2(forwardSample.x, forwardSample.z);
  const initialSceneRotationY = Number.isFinite(scene.rotation?.y) ? scene.rotation.y : null;
  const calibration = {
    modelScale: Number.isFinite(scene.scale?.x) ? scene.scale.x : null,
    sceneScale: [scene.scale.x, scene.scale.y, scene.scale.z],
    scenePosition: [scene.position.x, scene.position.y, scene.position.z],
    dipToMeters, dipToMetersMethod: 'camera-projection-z0-plane-v1',
    pixelsPerWorldUnit, analyticDipToMeters,
    host, camera: { fov: camera.fov, aspect: camera.aspect, position: camera.position.toArray() },
    modelHeightLocal: scene.scale.y > 0 ? worldHeight / scene.scale.y : null,
    modelHeightWorld: worldHeight, modelHeightDIP,
    legLength, legLengthLeft, legLengthRight, windowBounds: null,
    pathFrame: {
      sceneRotationY: initialSceneRotationY,
      forwardStage: forwardStage.toArray(),
      forwardSample: forwardSample.toArray(),
      initialYawRad: initialPathYawRad,
    },
  };
  const readRestHash = () => {
    const spatial = typeof probe.spatialDebug === 'function' ? probe.spatialDebug() : null;
    const rest = spatial && typeof spatial === 'object' ? spatial.rest : null;
    return rest && typeof rest.hash === 'string' ? rest.hash : null;
  };
  const restBefore = readRestHash();
  const api = window.__vrmGaitWorkbench ?? null;
  let workbenchStarted = null;
  if (mode === 'candidate') {
    if (!api || typeof api.start !== 'function' || typeof api.advance !== 'function') {
      throw new Error('gait workbench manual API 缺失');
    }
    const started = api.start({
      actor, command: { speed: 0, turnRate: 0 }, profile: {}, manualStep: true,
      renderMode: renderMode === 'single-pass' ? 'single-pass' : 'default',
    });
    if (!started?.ok) throw new Error(`workbench start 失败：${started?.reason ?? 'unknown'}`);
    workbenchStarted = true;
  }
  const commandAt = (t) => {
    for (const segment of segments) {
      if (t < segment.untilSeconds) return segment.command;
    }
    return segments.length ? segments[segments.length - 1].command : { speed: 0, turnRate: 0 };
  };
  // 与 scripts/avatar/locomotion/v78-task3-path.mjs 同规则（页面内不能 import ESM 文件）。
  const stepPath = (previous, command, dt) => {
    const targetSpeed = Math.min(0.45, Math.max(0, command.speed));
    const turnRate = Math.min(1.8, Math.max(-1.8, command.turnRate ?? 0));
    const rate = targetSpeed >= previous.speed ? 0.5 : 2.0;
    const speed = targetSpeed >= previous.speed
      ? Math.min(targetSpeed, previous.speed + rate * dt)
      : Math.max(targetSpeed, previous.speed - rate * dt);
    const yaw = Math.atan2(Math.sin(previous.yaw + turnRate * dt), Math.cos(previous.yaw + turnRate * dt));
    return {
      x: previous.x + Math.sin(yaw) * speed * dt,
      z: previous.z + Math.cos(yaw) * speed * dt,
      yaw, speed, turnRate,
    };
  };
  const boneKeys = [
    'root', 'hips', 'leftKnee', 'rightKnee', 'leftAnkle', 'rightAnkle',
    'leftToe', 'rightToe', 'leftFoot', 'rightFoot',
  ];
  const readBones = () => {
    const local = {}, stage = {};
    let localFinite = true;
    for (const key of boneKeys) {
      const target = nodes[key];
      if (!target) { local[key] = null; stage[key] = null; continue; }
      const world = target.getWorldPosition(new THREE.Vector3());
      const localPoint = scene.worldToLocal(world.clone());
      const l = [localPoint.x, localPoint.y, localPoint.z];
      const s = [world.x, world.y, world.z];
      if (!l.every(Number.isFinite) || !s.every(Number.isFinite)) localFinite = false;
      local[key] = l;
      stage[key] = s;
    }
    return { local, stage, localFinite };
  };
  const reduceSnapshot = (snap) => {
    if (!snap || typeof snap !== 'object' || typeof snap.active !== 'boolean') return null;
    return {
      active: snap.active, atSeconds: snap.atSeconds ?? null, phase: snap.phase ?? null,
      speed: snap.speed ?? null, yaw: snap.yaw ?? null, support: snap.support ?? null,
      degradedFrames: snap.degradedFrames ?? null, errors: snap.errors ?? null,
      lastDegradedReason: snap.lastDegradedReason ?? null, kneeBendDeg: snap.kneeBendDeg ?? null,
      baselineRestored: snap.baselineRestored ?? null, rest: snap.rest ?? null,
      renderMode: snap.renderMode ?? null,
      compatibility: snap.compatibility ?? null,
    };
  };
  let virtualState = { x: 0, z: 0, yaw: initialPathYawRad, speed: 0, turnRate: 0 };
  const samples = [];
  let duplicateFrames = 0, ipcErrors = 0, frameSeq = 0, pathUpdates = 0, timeout = false;
  let prevElapsed = null, prevFrame = null;
  let scenarioTime = 0;
  let lastUpdateScenarioTime = 0;
  const t0 = performance.now();
  const wallLimitMs = (durationSeconds + 15) * 1000;
  const nextRaf = () => new Promise((resolve) => requestAnimationFrame(resolve));
  const takeSample = async ({ step = false }) => {
    const command = commandAt(scenarioTime);
    let stepDt = 0;
    let pathUpdated = false;
    if (step && scenarioTime - lastUpdateScenarioTime > 0) {
      stepDt = Math.min(maxDtSeconds, scenarioTime - lastUpdateScenarioTime);
      if (workbenchStarted) api.advance({ actor, command, dt: stepDt });
      virtualState = stepPath(virtualState, command, stepDt);
      pathUpdates += 1;
      pathUpdated = true;
      lastUpdateScenarioTime = scenarioTime;
    } else if (workbenchStarted) {
      // 30Hz 预算跳过更新时仍用 dt=0 保持候选姿态显示（不推进状态）。
      api.advance({ actor, command, dt: 0 });
    }
    scene.updateMatrixWorld(true);
    const elapsed = Number.isFinite(controller?.clock?.elapsedTime) ? controller.clock.elapsedTime : null;
    const frameDebug = typeof controller?.frameDebug === 'object' && controller.frameDebug
      ? controller.frameDebug : null;
    const frameCounter = Number.isFinite(frameDebug?.frame) ? frameDebug.frame : null;
    const spatial = typeof probe.spatialDebug === 'function' ? probe.spatialDebug() : null;
    const atMs = performance.now() - t0;
    const bones = readBones();
    let windowRaw = null;
    try {
      const context = await window.wbfm?.pet?.getSpatialContext?.();
      windowRaw = context && typeof context === 'object' ? context : null;
    } catch { ipcErrors += 1; }
    if (!calibration.windowBounds && windowRaw &&
        Number.isFinite(windowRaw.width) && Number.isFinite(windowRaw.height)) {
      calibration.windowBounds = { width: windowRaw.width, height: windowRaw.height };
    }
    const boundsReceivedAtMs = performance.now() - t0;
    const snapshot = workbenchStarted ? reduceSnapshot(api.snapshot({ actor })) : null;
    const memoryRaw = performance.memory;
    const memory = memoryRaw ? {
      usedJSHeapSize: memoryRaw.usedJSHeapSize,
      totalJSHeapSize: memoryRaw.totalJSHeapSize,
      jsHeapSizeLimit: memoryRaw.jsHeapSizeLimit,
    } : null;
    samples.push({
      atMs, frameId: frameSeq,
      frameGeneration: Number.isFinite(spatial?.frameId) ? spatial.frameId : null,
      frameCounter, elapsedTime: elapsed,
      actualDt: elapsed !== null && prevElapsed !== null ? Math.max(0, elapsed - prevElapsed) : null,
      tickDt: stepDt, pathUpdated, scenarioTime,
      local: bones.local, stage: bones.stage, localFinite: bones.localFinite,
      windowRaw, boundsReceivedAtMs, memory,
      virtualRoot: { x: virtualState.x, z: virtualState.z },
      virtualYaw: virtualState.yaw, virtualSpeed: virtualState.speed,
      sceneRotationY: Number.isFinite(scene.rotation?.y) ? scene.rotation.y : null,
      command: { speed: command.speed ?? 0, turnRate: command.turnRate ?? 0 },
      candidate: snapshot,
    });
    frameSeq += 1;
    if (elapsed !== null) prevElapsed = elapsed;
    prevFrame = frameCounter;
  };
  // t=0 初始样本（不推进路径/步态；命令只设置，dt=0）。
  await takeSample({ step: false });
  for (;;) {
    await nextRaf();
    const atMs = performance.now() - t0;
    const elapsed = Number.isFinite(controller?.clock?.elapsedTime) ? controller.clock.elapsedTime : null;
    const frameDebug = typeof controller?.frameDebug === 'object' && controller.frameDebug
      ? controller.frameDebug : null;
    const frameCounter = Number.isFinite(frameDebug?.frame) ? frameDebug.frame : null;
    const duplicate = elapsed !== null && prevElapsed !== null && elapsed === prevElapsed &&
      (frameCounter === null || frameCounter === prevFrame);
    if (duplicate) {
      duplicateFrames += 1;
      if (atMs > wallLimitMs) { timeout = true; break; }
      continue;
    }
    const dtRaw = elapsed !== null && prevElapsed !== null ? Math.max(0, elapsed - prevElapsed) : 0;
    const dt = Math.min(maxDtSeconds, dtRaw);
    scenarioTime += dt;
    // 冻结资源预算：虚拟路径更新 ≤30Hz；预算不足时跳过本 tick，下次用累计 elapsed dt 推进。
    const canUpdate = pathUpdates + 1 <= scenarioTime * 30 + 1e-9;
    await takeSample({ step: canUpdate });
    if (scenarioTime >= durationSeconds) break;
    if (atMs > wallLimitMs) { timeout = true; break; }
  }
  let finalSnapshot = null;
  if (workbenchStarted) {
    finalSnapshot = api.stop({ actor });
  }
  const restAfter = readRestHash();
  return {
    calibration,
    samples,
    diagnostics: {
      duplicateFrames, ipcErrors, frameSeq, pathUpdates, timeout,
      renderMode: mode === 'candidate' ? (renderMode === 'single-pass' ? 'single-pass' : 'default') : null,
      workbenchStarted: Boolean(workbenchStarted), finalSnapshot,
      rest: {
        hashBefore: restBefore, hashAfter: restAfter,
        unchanged: restBefore !== null && restAfter !== null ? restBefore === restAfter : null,
      },
    },
    durationMs: samples.length >= 2 ? samples[samples.length - 1].atMs - samples[0].atMs : null,
  };
}

export function task3WorkbenchReadyInPage({ actor = 0 } = {}) {
  const probe = (window.__vrmDebugAll ?? [])[actor] ?? null;
  const api = window.__vrmGaitWorkbench;
  const humanoid = probe?.vrm?.humanoid ?? null;
  return Boolean(
    api && typeof api.start === 'function' && typeof api.advance === 'function' &&
    probe?.vrm?.scene && probe.vrm.scene.scale?.x > 0 &&
    humanoid?.getNormalizedBoneNode?.('hips') &&
    humanoid?.getNormalizedBoneNode?.('leftFoot') &&
    humanoid?.getNormalizedBoneNode?.('rightFoot'),
  );
}

export function installTask3RafProbeInPage() {
  if (window.__v78T3RafProbe?.installed) return true;
  const raf = window.requestAnimationFrame.bind(window);
  const probe = { installed: true, active: false, entries: [], longTasks: [], windowStart: 0 };
  window.__v78T3RafProbe = probe;
  window.requestAnimationFrame = (callback) => raf((time) => {
    const before = performance.now();
    try { return callback(time); } finally {
      if (probe.active) {
        const now = performance.now();
        probe.entries.push([now - probe.windowStart, Math.max(0, now - before)]);
        if (probe.entries.length > 200000) probe.entries.splice(0, 50000);
      }
    }
  });
  try {
    new PerformanceObserver((list) => {
      if (!probe.active) return;
      for (const entry of list.getEntries()) probe.longTasks.push(entry.duration);
    }).observe({ type: 'longtask', buffered: false });
  } catch { /* longtask may be unsupported */ }
  return true;
}

export function startTask3RafWindowInPage() {
  const probe = window.__v78T3RafProbe;
  if (!probe) return false;
  probe.entries = [];
  probe.longTasks = [];
  probe.windowStart = performance.now();
  probe.active = true;
  return true;
}

export function stopTask3RafWindowInPage({ bucketMs = 10000 } = {}) {
  const probe = window.__v78T3RafProbe;
  if (!probe) return null;
  probe.active = false;
  const entries = probe.entries.slice();
  const durations = entries.map((entry) => entry[1]);
  const pct = (list, p) => {
    if (!list.length) return null;
    const sorted = [...list].sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))];
  };
  const overallP95Ms = pct(durations, 0.95);
  const buckets = new Map();
  for (const [relativeMs, duration] of entries) {
    const key = Math.floor(Math.max(0, relativeMs) / bucketMs);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(duration);
  }
  const bucketP95s = [...buckets.values()].map((list) => pct(list, 0.95)).filter(Number.isFinite);
  const bucketP95AvgMs = bucketP95s.length
    ? bucketP95s.reduce((sum, value) => sum + value, 0) / bucketP95s.length : null;
  const longTasks = probe.longTasks.slice();
  return {
    entries: entries.length, overallP95Ms, bucketP95AvgMs, bucketP95s,
    maxMs: durations.length ? Math.max(...durations) : null,
    longTasks: longTasks.length, longTaskMaxMs: longTasks.length ? Math.max(...longTasks) : null,
  };
}

/** Round 2 single-pass 截图用：按 controller 渲染 tick 手动推进步态，由产品单次渲染显示。 */
export async function runTask3VisualLoopInPage({ actor = 0, command, durationMs }) {
  const api = window.__vrmGaitWorkbench;
  const probe = (window.__vrmDebugAll ?? [])[actor] ?? null;
  const controller = probe?.controller;
  if (!api || typeof api.advance !== 'function') return false;
  api.advance({ actor, command, dt: 0 });
  let previous = Number.isFinite(controller?.clock?.elapsedTime) ? controller.clock.elapsedTime : null;
  const start = performance.now();
  await new Promise((resolve) => {
    const tick = () => {
      const elapsed = Number.isFinite(controller?.clock?.elapsedTime) ? controller.clock.elapsedTime : null;
      if (elapsed !== null && previous !== null && elapsed !== previous) {
        api.advance({ actor, command, dt: Math.min(0.1, Math.max(0, elapsed - previous)) });
      }
      if (elapsed !== null) previous = elapsed;
      if (performance.now() - start >= durationMs) resolve();
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  return true;
}

export function buildTask3CommandSegments(scenarioName) {
  const scenario = getScenario(scenarioName);
  if (!scenario) throw new Error(`未知场景：${scenarioName}`);
  const switchAt = scenarioCommandSwitchSeconds(scenarioName);
  if (switchAt === null) {
    return [{ untilSeconds: scenario.durationSeconds + 60, command: scenarioCommand(scenarioName, 0) }];
  }
  return [
    { untilSeconds: switchAt, command: scenarioCommand(scenarioName, 0) },
    { untilSeconds: scenario.durationSeconds + 60, command: scenarioCommand(scenarioName, switchAt) },
  ];
}

async function waitFor(fn, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`等待超时：${label}`);
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
}

export async function ensureTask3Pet(browser, model) {
  const main = await waitFor(async () => {
    const windows = await listWindowIdentities(browser);
    return findOptionalUniqueWindow(windows, 'main');
  }, 30_000, 'main 窗口');
  if (!main) throw new Error('未找到 main 窗口');
  if (model) {
    await waitFor(async () => main.page.evaluate(() =>
      typeof window.wbfm?.pet?.open === 'function' && typeof window.wbfm?.pet?.close === 'function')
      .catch(() => false), 20_000, 'main pet bridge');
    const currentPet = findOptionalUniqueWindow(await listWindowIdentities(browser), 'pet');
    if (currentPet) {
      await main.page.evaluate(async () => { await window.wbfm.pet.close(); });
      await waitFor(async () => {
        const now = await listWindowIdentities(browser);
        return findOptionalUniqueWindow(now, 'pet') === null;
      }, 15_000, 'pet 窗口关闭');
    }
    const opened = await main.page.evaluate(async (id) => {
      try { return Boolean(await window.wbfm.pet.open(id)); } catch { return false; }
    }, model);
    if (!opened) throw new Error('pet:open 返回 false');
  }
  return waitFor(async () => {
    const windows = await listWindowIdentities(browser);
    return findOptionalUniqueWindow(windows, 'pet');
  }, 30_000, 'pet 窗口');
}

/**
 * 场景前唤醒桌宠并等待朝向稳定：产品 75s 无互动会平滑背对（旋转 π），
 * 期间场景旋转变化会污染隔离工装（固定 stage 轴）与截图；用正常 pointermove
 * 交互唤醒（不改产品循环/状态机），待 faceAway=false 且 scene.rotation.y 稳定后开始。
 */
export async function wakePetFacing(page, { maxWaitMs = 6000 } = {}) {
  await page.evaluate(() => {
    try {
      // 必须带有效坐标：无坐标的合成 Event 会让 pointer gaze 计算出 NaN，污染姿态/渲染。
      const x = Math.round((window.innerWidth || 271) / 2);
      const y = Math.round((window.innerHeight || 481) / 2);
      const event = typeof PointerEvent === 'function'
        ? new PointerEvent('pointermove', {
          clientX: x, clientY: y, bubbles: true, pointerId: 1, pointerType: 'mouse', isPrimary: true,
        })
        : new MouseEvent('pointermove', { clientX: x, clientY: y, bubbles: true });
      window.dispatchEvent(event);
    } catch { /* ignore */ }
  }).catch(() => {});
  // pointermove 会触发产品 1.5s interact(60fps) 尾巴；等回 idle(30fps) 再开始采样，
  // 同时覆盖背对→转回正面的平滑转身时间，确保场景内场景旋转稳定。
  await new Promise((resolve) => setTimeout(resolve, 1900));
  const deadline = Date.now() + maxWaitMs;
  let previousRot = null;
  let stableCount = 0;
  let info = null;
  while (Date.now() < deadline) {
    info = await page.evaluate(() => {
      const probe = window.__vrmDebugAll?.[0] ?? null;
      let away = null;
      try { away = probe?.state?.()?.faceAway ?? null; } catch { away = null; }
      const rot = probe?.vrm?.scene?.rotation?.y;
      return { away: away === false ? false : away, rot: typeof rot === 'number' ? rot : null };
    }).catch(() => null);
    if (info && info.rot !== null) {
      if (previousRot !== null && Math.abs(info.rot - previousRot) < 0.002) stableCount += 1;
      else stableCount = 0;
      if (info.away === false && stableCount >= 2) return info;
      previousRot = info.rot;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return info;
}

export async function waitForTask3Ready(page, actor, { requireWorkbench = false } = {}) {
  return waitFor(async () => {
    const capability = await page.evaluate(readV78CapabilityInPage, { actor }).catch(() => null);
    const baseReady = capability?.vrm && capability.ready && capability.bones?.hips && capability.bones?.feet;
    if (!baseReady) return null;
    if (!requireWorkbench) return capability;
    const ready = await page.evaluate(task3WorkbenchReadyInPage, { actor }).catch(() => false);
    return ready ? capability : null;
  }, 60_000, 'VRM/工装就绪');
}

function metricValue(metrics, name) {
  if (!Array.isArray(metrics)) return null;
  const row = metrics.find((item) => item?.name === name);
  return row && finite(row.value) ? row.value : null;
}

function summarizeBounds(rawSamples) {
  const contexts = rawSamples.map((row) => row?.windowRaw).filter(Boolean);
  const keys = new Set(contexts.map((ctx) => `${round(ctx.x, 2)}|${round(ctx.y, 2)}|${round(ctx.width, 2)}|${round(ctx.height, 2)}`));
  const sizes = [...new Set(contexts.map((ctx) => `${round(ctx.width, 2)}x${round(ctx.height, 2)}`))];
  const boundsDistinct = keys.size;
  const boundsFixed = contexts.length > 0 && boundsDistinct === 1;
  return {
    contexts: contexts.length, boundsDistinct, boundsFixed, boundsSizes: sizes.slice(0, 4),
    realSetBoundsObserved: boundsFixed ? 0 : Math.max(1, boundsDistinct - 1),
  };
}

/**
 * 运行单个场景并保存原始 JSON（临时目录）；返回白名单汇总（可入库）。
 * @param {object} options
 */
export async function collectTask3Run(options) {
  const {
    page, actor = 0, modelToken, mode, scenarioName, round: roundIndex = 1, rawDir,
    prefix, resource = false, cdpSession = null, renderMode = 'default', campaign = null,
  } = options;
  if (!['baseline', 'candidate'].includes(mode)) throw new Error('mode 需为 baseline/candidate');
  const scenario = getScenario(scenarioName);
  if (!scenario) throw new Error(`未知场景：${scenarioName}`);
  const segments = buildTask3CommandSegments(scenarioName);
  const pageErrors = [];
  const onPageError = (error) => {
    if (pageErrors.length < 5) pageErrors.push(sanitizeSamplerText(error?.message ?? String(error)));
  };
  page.on('pageerror', onPageError);
  try {
    const capability = await page.evaluate(readV78CapabilityInPage, { actor });
    let perfBefore = null, perfAfter = null;
    let counters = null, counterReady = null;
    if (resource) {
      await page.evaluate(installTask3RafProbeInPage);
      await page.evaluate(startTask3RafWindowInPage);
      if (cdpSession) {
        try { perfBefore = await cdpSession.send('Performance.getMetrics'); } catch { perfBefore = null; }
      }
      counters = startElectronCounters({ samples: 31, intervalSeconds: 1 });
      counterReady = await Promise.race([
        counters.ready,
        new Promise((resolve) => setTimeout(() => resolve(null), 15_000)),
      ]);
    }
    const wallStart = Date.now();
    const result = await page.evaluate(runTask3SamplingInPage, {
      actor, mode, segments, durationSeconds: scenario.durationSeconds, maxDtSeconds: 0.1,
      renderMode,
    });
    const wallMs = Date.now() - wallStart;
    let rafStats = null;
    let counterDone = null;
    if (resource) {
      try { rafStats = await page.evaluate(stopTask3RafWindowInPage, { bucketMs: 10_000 }); } catch { rafStats = null; }
      if (cdpSession) {
        try { perfAfter = await cdpSession.send('Performance.getMetrics'); } catch { perfAfter = null; }
      }
      counterDone = counters ? await counters.done.catch(() => null) : null;
    }
    const calibration = result.calibration;
    const movementId = `v78-t3-${scenarioName}-r${roundIndex}-1`;
    const metricsCalibration = { ...calibration };
    const samples = result.samples.map((row) => buildTask3Sample(row, metricsCalibration, movementId));
    const frozen = FROZEN_T3_MODELS[modelToken] ?? null;
    const metricInput = frozen
      ? { legLength: frozen.legLength, groundY: frozen.groundY }
      : { legLength: calibration.legLength, groundY: null };
    const metrics = computeRunMetrics({ scenarioName, mode, samples, calibration: metricInput });
    const rawSamples = result.samples;
    const sceneRotations = rawSamples.map((row) => row?.sceneRotationY).filter(finite);
    const sceneRotationRangeRad = sceneRotations.length
      ? round(Math.max(...sceneRotations) - Math.min(...sceneRotations), 5) : null;
    const bounds = summarizeBounds(rawSamples);
    const intervals = samples.slice(1).map((sample, index) => sample.atMs - samples[index].atMs)
      .filter((dt) => finite(dt) && dt >= 0);
    const sampleInterval = {
      medianMs: round(percentile(intervals, 0.5), 3),
      p95Ms: round(percentile(intervals, 0.95), 3),
      maxMs: intervals.length ? round(Math.max(...intervals), 3) : null,
      blockedFrames: intervals.filter((dt) => dt > 250).length,
    };
    const heaps = rawSamples.map((row) => row?.memory?.usedJSHeapSize)
      .filter(finite).map((bytes) => bytes / 1024 / 1024);
    const heap = heaps.length ? {
      peakMB: round(Math.max(...heaps), 3), startMB: round(heaps[0], 3), endMB: round(heaps[heaps.length - 1], 3),
      samples: heaps.length,
    } : null;
    let resourceSummary = null;
    if (resource) {
      const counterSummary = counterDone?.summary ?? {
        cpuAvailable: false, cpuAveragePct: null, gpuAvailable: false, gpuAveragePct: null,
        gpuReason: 'counter-not-started', cpuSampleCount: 0, gpuSampleCount: 0, sampleCount: 0,
      };
      let scriptDurationMsPerSec = null, scriptDurationDeltaSec = null;
      if (perfBefore && perfAfter) {
        const start = metricValue(perfBefore.metrics, 'ScriptDuration');
        const end = metricValue(perfAfter.metrics, 'ScriptDuration');
        if (start !== null && end !== null && wallMs > 0) {
          scriptDurationDeltaSec = end - start;
          scriptDurationMsPerSec = (scriptDurationDeltaSec * 1000) / (wallMs / 1000);
        }
      }
      const scenarioTimes = samples.map((s) => s.scenarioTime).filter(finite);
      const scenarioDuration = scenarioTimes.length >= 2
        ? scenarioTimes[scenarioTimes.length - 1] - scenarioTimes[0] : null;
      const updates = result.diagnostics.pathUpdates ?? 0;
      const updateRateHz = scenarioDuration && scenarioDuration > 0 ? updates / scenarioDuration : null;
      resourceSummary = {
        durationMs: wallMs,
        scenarioDurationSeconds: round(scenarioDuration, 4),
        cpuAvailable: counterSummary.cpuAvailable,
        cpuAveragePct: counterSummary.cpuAveragePct,
        cpuSampleCount: counterSummary.cpuSampleCount,
        gpuAvailable: counterSummary.gpuAvailable,
        gpuAveragePct: counterSummary.gpuAveragePct,
        gpuSampleCount: counterSummary.gpuSampleCount,
        gpuReason: counterSummary.gpuReason,
        counterSampleCount: counterSummary.sampleCount,
        counterError: counterSummary.error ? sanitizeSamplerText(String(counterSummary.error)) : null,
        electronPidCount: Array.isArray(counterReady?.pids) ? counterReady.pids.length : 0,
        scriptDurationMsPerSec: round(scriptDurationMsPerSec, 3),
        scriptDurationDeltaSec: round(scriptDurationDeltaSec, 6),
        rafP95AvgMs: round(rafStats?.bucketP95AvgMs ?? null, 3),
        rafOverallP95Ms: round(rafStats?.overallP95Ms ?? null, 3),
        rafMaxMs: round(rafStats?.maxMs ?? null, 3),
        rafCallbackEntries: rafStats?.entries ?? null,
        longTasks: rafStats?.longTasks ?? null,
        longTaskMaxMs: round(rafStats?.longTaskMaxMs ?? null, 3),
        heapPeakMB: heap?.peakMB ?? null,
        heapStartMB: heap?.startMB ?? null,
        heapEndMB: heap?.endMB ?? null,
        sampleIntervalP95Ms: sampleInterval.p95Ms,
        sampleIntervalMaxMs: sampleInterval.maxMs,
        blockedFrames: sampleInterval.blockedFrames,
        boundsDistinct: bounds.boundsDistinct,
        boundsFixed: bounds.boundsFixed,
        boundsSizes: bounds.boundsSizes,
        realSetBoundsObserved: bounds.realSetBoundsObserved,
        virtualPathUpdates: updates,
        virtualPathUpdateRateHz: round(updateRateHz, 3),
        virtualPathUpdatePolicy: 'at-most-once-per-controller-render-tick',
        renderMode: mode === 'candidate' ? (renderMode === 'single-pass' ? 'single-pass' : 'default') : null,
      };
    }
    const finalSnapshot = result.diagnostics.finalSnapshot?.snapshot ?? result.diagnostics.finalSnapshot ?? null;
    const workbenchFinal = finalSnapshot && typeof finalSnapshot === 'object' ? {
      active: finalSnapshot.active ?? null, degradedFrames: finalSnapshot.degradedFrames ?? null,
      errors: finalSnapshot.errors ?? null, rest: finalSnapshot.rest ?? null,
      baselineRestored: finalSnapshot.baselineRestored ?? null,
      renderMode: finalSnapshot.renderMode ?? result.diagnostics.renderMode ?? null,
      compatibility: finalSnapshot.compatibility ?? null,
    } : null;
    const summary = {
      schema: TASK3_RUN_SCHEMA,
      label: options.label ?? prefix ?? null,
      campaign, renderMode: result.diagnostics.renderMode ?? null,
      modelToken, mode, scenario: scenarioName, round: roundIndex, movementId,
      externalOriginSource: 'virtual-forward-path',
      model: {
        hash: capability?.modelHash ?? null, rig: capability?.rig ?? null,
        metaVersion: capability?.metaVersion ?? null, actor: Number.isInteger(actor) ? actor : 0,
        bones: capability?.bones ?? null,
      },
      calibration: {
        modelScale: round(calibration.modelScale, 6), dipToMeters: round(calibration.dipToMeters, 8),
        dipToMetersMethod: calibration.dipToMetersMethod ?? null,
        pixelsPerWorldUnit: round(calibration.pixelsPerWorldUnit, 4),
        analyticDipToMeters: round(calibration.analyticDipToMeters, 8),
        host: calibration.host ?? null, camera: calibration.camera ?? null,
        modelHeightLocal: round(calibration.modelHeightLocal, 5),
        modelHeightWorld: round(calibration.modelHeightWorld, 5),
        modelHeightDIP: round(calibration.modelHeightDIP, 2),
        legLength: round(calibration.legLength, 5),
        legLengthLeft: round(calibration.legLengthLeft, 5),
        legLengthRight: round(calibration.legLengthRight, 5),
        windowBounds: calibration.windowBounds ?? null,
        pathFrame: calibration.pathFrame ?? null,
      },
      timing: {
        samples: samples.length, rawSamples: rawSamples.length, durationMs: round(result.durationMs, 2),
        duplicateFrames: result.diagnostics.duplicateFrames,
        ipcErrors: result.diagnostics.ipcErrors,
        timeout: result.diagnostics.timeout,
        pathUpdates: result.diagnostics.pathUpdates,
        sampleInterval,
        sceneRotationRangeRad,
      },
      bounds,
      seriesValidation: validateTask3Series(samples),
      rest: result.diagnostics.rest,
      workbenchFinal,
      metrics,
      resource: resourceSummary,
      heap,
      pageErrors,
    };
    const out = path.resolve(rawDir, `${prefix}.raw.json`);
    await mkdir(path.dirname(out), { recursive: true });
    await writeFile(out, `${JSON.stringify({
      schema: TASK3_RAW_SCHEMA,
      label: summary.label, campaign, renderMode: summary.renderMode,
      modelToken, mode, scenario: scenarioName, round: roundIndex, movementId,
      externalOriginSource: 'virtual-forward-path',
      capability, calibration, diagnostics: {
        ...result.diagnostics,
        duplicateFrames: result.diagnostics.duplicateFrames,
        finalSnapshot,
      },
      durationMs: result.durationMs, samples: rawSamples, pageErrors,
    }, null, 2)}\n`, 'utf8');
    return { summary, rawFile: `${prefix}.raw.json` };
  } finally {
    page.off('pageerror', onPageError);
  }
}

function parseArgs(argv) {
  const options = {
    cdp: 'http://127.0.0.1:43142', model: null, mode: 'candidate', scenario: 'S1-const',
    round: 1, label: 'v78-t3', out: null, summaryOut: null, resource: false,
    renderMode: 'default', campaign: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const [key, inline] = argv[i].split('=', 2);
    const value = () => inline ?? argv[++i];
    if (key === '--cdp') options.cdp = value();
    else if (key === '--model') options.model = value();
    else if (key === '--mode') options.mode = value();
    else if (key === '--scenario') options.scenario = value();
    else if (key === '--round') options.round = Number(value());
    else if (key === '--label') options.label = value();
    else if (key === '--out') options.out = value();
    else if (key === '--summary-out') options.summaryOut = value();
    else if (key === '--resource') options.resource = value() !== 'false';
    else if (key === '--render-mode') options.renderMode = value();
    else if (key === '--campaign') options.campaign = value();
    else throw new Error(`未知参数：${key}`);
  }
  return options;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const { chromium } = await import('playwright');
  const browser = await chromium.connectOverCDP(options.cdp);
  try {
    const pet = await ensureTask3Pet(browser, options.model);
    const page = pet.page;
    await waitForTask3Ready(page, 0, { requireWorkbench: options.mode === 'candidate' });
    await wakePetFacing(page);
    await page.waitForTimeout(300);
    const modelToken = options.model;
    if (!modelToken) throw new Error('单跑需 --model 指定模型');
    const rawDir = path.dirname(path.resolve(options.out ?? path.join(os.tmpdir(),
      `wbfm-v78-t3-${options.label}-${options.scenario}-${options.mode}-r${options.round}-${Date.now()}.json`)));
    const prefix = path.basename(path.resolve(options.out ?? path.join(rawDir, `${options.label}-${options.scenario}-${options.mode}-r${options.round}.json`)))
      .replace(/\.json$/i, '');
    let cdpSession = null;
    if (options.resource) {
      try {
        cdpSession = await page.context().newCDPSession(page);
        await cdpSession.send('Performance.enable');
      } catch { cdpSession = null; }
    }
    const { summary, rawFile } = await collectTask3Run({
      page, actor: 0, modelToken, mode: options.mode, scenarioName: options.scenario,
      round: options.round ?? 1, rawDir, prefix, resource: options.resource, cdpSession,
      label: options.label, renderMode: options.renderMode, campaign: options.campaign,
    });
    const summaryOut = path.resolve(options.summaryOut ?? path.join(rawDir, `${prefix}.summary.json`));
    await writeFile(summaryOut, `${JSON.stringify({ ...summary, rawFile }, null, 2)}\n`, 'utf8');
    console.log(JSON.stringify({ rawFile, summaryOut, ...summary }, null, 2));
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`[v78-task3] ${sanitizeSamplerText(error?.message ?? error)}`);
    process.exitCode = 1;
  });
}
