#!/usr/bin/env node
/**
 * v7.8 Task 1 真机采样工装：真实 VRM0/VRM1 桌宠逐帧采样 + 主进程 getSpatialContext 同步。
 * 只读探针/采样，不改产品动画循环；原始脱敏 JSON 写临时目录，仅汇总入仓。
 * 用法：node scripts/avatar/v78-locomotion-sample.mjs --cdp=http://127.0.0.1:43142 \
 *   --model=vrm:builtin:feibi --label=vrm0-idle --duration=3000
 */
import { mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { findOptionalUniqueWindow, listWindowIdentities } from '../cdp-window-identity.mjs';
import { sanitizeSamplerText } from './idle-presence-sample.mjs';
import { buildV78Sample, summarizeV78Series } from './locomotion/v78-sample.mjs';

export function readV78CapabilityInPage({ actor }) {
  const probes = window.__vrmDebugAll ?? [];
  const probe = probes[actor] ?? null;
  if (!probe || !probe.vrm) {
    return {
      probeAvailable: Boolean(probe), vrm: false, ready: false, rig: null, metaVersion: null,
      modelHash: null, actors: probes.length,
      bones: { hips: false, upperLegs: false, knees: false, feet: false, toes: false },
    };
  }
  const humanoid = probe.vrm.humanoid;
  const has = (name) => Boolean(humanoid?.getNormalizedBoneNode?.(name));
  const uuid = String(probe.vrm.scene?.uuid ?? '');
  let hash = 2166136261;
  for (const char of uuid) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return {
    probeAvailable: true, vrm: true,
    ready: Boolean(probe.vrm.scene && probe.vrm.scene.scale?.x > 0),
    rig: probe.controller?.rig ?? null,
    metaVersion: probe.vrm.meta?.metaVersion ?? null,
    modelHash: uuid ? (hash >>> 0).toString(16).slice(0, 8) : null,
    actors: probes.length,
    bones: {
      hips: has('hips'), upperLegs: has('leftUpperLeg') && has('rightUpperLeg'),
      knees: has('leftLowerLeg') && has('rightLowerLeg'),
      feet: has('leftFoot') && has('rightFoot'), toes: has('leftToes') && has('rightToes'),
    },
  };
}

/** 页面内采样：只读 VRM/相机/窗口上下文；返回原始标定与逐帧样本（未归一化）。 */
export async function runV78SamplingInPage({ actor, durationMs }) {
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
    ? [state.host[0], state.host[1]]
    : [window.innerWidth, window.innerHeight];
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
  const calibration = {
    modelScale: Number.isFinite(scene.scale?.x) ? scene.scale.x : null,
    sceneScale: [scene.scale.x, scene.scale.y, scene.scale.z],
    scenePosition: [scene.position.x, scene.position.y, scene.position.z],
    dipToMeters, dipToMetersMethod: 'camera-projection-z0-plane-v1',
    pixelsPerWorldUnit, analyticDipToMeters,
    host, camera: { fov: camera.fov, aspect: camera.aspect, position: camera.position.toArray() },
    modelHeightLocal: scene.scale.y > 0 ? worldHeight / scene.scale.y : null,
    modelHeightWorld: worldHeight, modelHeightDIP,
    legLength, legLengthLeft, legLengthRight,
  };
  const t0 = performance.now();
  const samples = [];
  let duplicateFrames = 0, ipcErrors = 0, frameSeq = 0;
  let prevElapsed = null, prevFrame = null;
  const nextRaf = () => new Promise((resolve) => requestAnimationFrame(resolve));
  for (;;) {
    await nextRaf();
    const atMs = performance.now() - t0;
    scene.updateMatrixWorld(true);
    const elapsed = Number.isFinite(controller?.clock?.elapsedTime) ? controller.clock.elapsedTime : null;
    const frameDebug = typeof controller?.frameDebug === 'object' && controller.frameDebug
      ? controller.frameDebug : null;
    const frameCounter = Number.isFinite(frameDebug?.frame) ? frameDebug.frame : null;
    const spatial = typeof probe.spatialDebug === 'function' ? probe.spatialDebug() : null;
    const duplicate = elapsed !== null && prevElapsed !== null && elapsed === prevElapsed &&
      (frameCounter === null || frameCounter === prevFrame);
    if (duplicate) {
      duplicateFrames += 1;
      if (atMs >= durationMs) break;
      continue;
    }
    const read = (target) => {
      if (!target) return null;
      const world = target.getWorldPosition(new THREE.Vector3());
      const local = scene.worldToLocal(world.clone());
      return { world: [world.x, world.y, world.z], local: [local.x, local.y, local.z] };
    };
    const keys = ['root', 'hips', 'leftKnee', 'rightKnee', 'leftAnkle', 'rightAnkle',
      'leftToe', 'rightToe', 'leftFoot', 'rightFoot'];
    const local = {}, stage = {};
    for (const key of keys) {
      const point = read(nodes[key]);
      local[key] = point?.local ?? null;
      stage[key] = point?.world ?? null;
    }
    let windowRaw = null;
    try {
      const context = await window.wbfm?.pet?.getSpatialContext?.();
      windowRaw = context && typeof context === 'object' ? context : null;
    } catch {
      ipcErrors += 1;
    }
    const boundsReceivedAtMs = performance.now() - t0;
    const actualDt = elapsed !== null && prevElapsed !== null ? Math.max(0, elapsed - prevElapsed) : null;
    samples.push({
      atMs, frameId: frameSeq,
      frameGeneration: Number.isFinite(spatial?.frameId) ? spatial.frameId : null,
      frameCounter, actualDt, elapsedTime: elapsed, local, stage,
      windowRaw, boundsReceivedAtMs,
    });
    frameSeq += 1;
    prevElapsed = elapsed;
    prevFrame = frameCounter;
    if (atMs >= durationMs) break;
  }
  return { calibration, samples, diagnostics: { duplicateFrames, ipcErrors, frameSeq } };
}

function parseArgs(argv) {
  const options = {
    cdp: 'http://127.0.0.1:43142', model: null, label: 'v78', duration: 3000,
    settle: 1200, actor: 0, out: null, summaryOut: null, movementId: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const [key, inline] = argv[i].split('=', 2);
    const value = () => inline ?? argv[++i];
    if (key === '--cdp') options.cdp = value();
    else if (key === '--model') options.model = value();
    else if (key === '--label') options.label = value();
    else if (key === '--duration') options.duration = Number(value());
    else if (key === '--settle') options.settle = Number(value());
    else if (key === '--actor') options.actor = Number(value());
    else if (key === '--out') options.out = value();
    else if (key === '--summary-out') options.summaryOut = value();
    else if (key === '--movement-id') options.movementId = value();
    else throw new Error(`未知参数：${key}`);
  }
  if (!Number.isFinite(options.duration) || options.duration < 500 || options.duration > 60_000) {
    throw new Error('--duration 需在 500..60000ms');
  }
  if (!Number.isFinite(options.settle) || options.settle < 0 || options.settle > 20_000) {
    throw new Error('--settle 需在 0..20000ms');
  }
  if (!Number.isInteger(options.actor) || options.actor < 0) throw new Error('--actor 必须是非负整数');
  if (!/^[\w:.-]{1,64}$/.test(options.label)) throw new Error('--label 仅允许字母数字与 : . _ -');
  return options;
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

async function waitForRoleWindow(browser, role, timeoutMs) {
  return waitFor(async () => {
    const windows = await listWindowIdentities(browser);
    return findOptionalUniqueWindow(windows, role);
  }, timeoutMs, `role=${role} 窗口`);
}

async function ensurePet(browser, options) {
  const main = await waitForRoleWindow(browser, 'main', 30_000);
  if (!main) throw new Error('未找到 main 窗口');
  if (options.model) {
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
    const opened = await main.page.evaluate(async (model) => {
      try { return Boolean(await window.wbfm.pet.open(model)); } catch { return false; }
    }, options.model);
    if (!opened) throw new Error('pet:open 返回 false');
  } else if (!findOptionalUniqueWindow(await listWindowIdentities(browser), 'pet')) {
    throw new Error('未找到 pet 窗口；请传 --model 让 main 窗口打开指定模型');
  }
  return waitForRoleWindow(browser, 'pet', 30_000);
}

async function waitForReady(page, actor, timeoutMs) {
  return waitFor(async () => {
    const capability = await page.evaluate(readV78CapabilityInPage, { actor }).catch(() => null);
    return capability?.vrm && capability.ready && capability.bones?.hips && capability.bones?.feet
      ? capability : null;
  }, timeoutMs, 'VRM probe 就绪');
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const { chromium } = await import('playwright');
  const browser = await chromium.connectOverCDP(options.cdp);
  const pageErrors = [];
  try {
    const pet = await ensurePet(browser, options);
    const page = pet.page;
    page.on('pageerror', (error) => {
      if (pageErrors.length < 5) pageErrors.push(sanitizeSamplerText(error.message));
    });
    await waitForReady(page, options.actor, 45_000);
    await page.waitForTimeout(options.settle);
    const capability = await page.evaluate(readV78CapabilityInPage, { actor: options.actor });
    const movementId = options.movementId ?? `v78-baseline-${options.label}-1`;
    const result = await page.evaluate(runV78SamplingInPage, {
      actor: options.actor, durationMs: options.duration,
    });
    const samples = result.samples.map((row) => buildV78Sample(row, result.calibration, movementId));
    const summary = summarizeV78Series({
      label: options.label, modelToken: options.model, actor: options.actor, capability,
      calibration: result.calibration, rawSamples: result.samples, samples,
      diagnostics: result.diagnostics, pageErrors,
    });
    const out = path.resolve(options.out ?? path.join(os.tmpdir(),
      `wbfm-v78-locomotion-${options.label}-${Date.now()}.json`));
    const summaryOut = path.resolve(options.summaryOut ?? out.replace(/\.json$/i, '.summary.json'));
    await mkdir(path.dirname(out), { recursive: true });
    await writeFile(out, `${JSON.stringify({
      schema: '7.8-locomotion-raw-v1', label: options.label, modelToken: options.model,
      capability, calibration: result.calibration, diagnostics: result.diagnostics,
      movementId, samples: result.samples,
    }, null, 2)}\n`, 'utf8');
    await writeFile(summaryOut, `${JSON.stringify({ ...summary, movementId }, null, 2)}\n`, 'utf8');
    console.log(JSON.stringify({ out, summaryOut, ...summary, movementId }, null, 2));
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`[v78-locomotion] ${sanitizeSamplerText(error?.message ?? error)}`);
    process.exitCode = 1;
  });
}
