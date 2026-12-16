#!/usr/bin/env node
/**
 * v7.8 Task 2 真机工装验证：在隔离 pet 窗启动 __vrmGaitWorkbench（additive:false），
 * 采集骨点/膝角/degraded/REST hash/截图；不修改产品循环，不写 repo 原始轨迹。
 * 用法：node scripts/avatar/v78-gait-workbench.mjs --cdp=http://127.0.0.1:43142 \
 *   --model=vrm:builtin:feibi --label=vrm0-walk --mode=walk --duration=3000 --speed=0.3
 */
import { mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { findOptionalUniqueWindow, listWindowIdentities } from '../cdp-window-identity.mjs';
import { sanitizeSamplerText } from './idle-presence-sample.mjs';

export function readGaitSampleInPage({ actor }) {
  const probe = (window.__vrmDebugAll ?? [])[actor] ?? null;
  const THREE = probe?.three ?? null;
  const humanoid = probe?.vrm?.humanoid ?? null;
  const read = (name) => {
    const node = humanoid?.getNormalizedBoneNode?.(name);
    if (!node || !THREE) return null;
    const v = node.getWorldPosition(new THREE.Vector3());
    return [v.x, v.y, v.z];
  };
  const snapshot = window.__vrmGaitWorkbench?.snapshot?.({ actor }) ?? null;
  const spatial = typeof probe?.spatialDebug === 'function' ? probe.spatialDebug() : null;
  return {
    at: performance.now(),
    snapshot,
    bones: {
      hips: read('hips'), leftKnee: read('leftLowerLeg'), leftFoot: read('leftFoot'),
      rightKnee: read('rightLowerLeg'), rightFoot: read('rightFoot'),
      leftHand: read('leftHand'), rightHand: read('rightHand'),
    },
    rest: spatial && typeof spatial === 'object' ? spatial.rest ?? null : null,
  };
}

export function readGaitModelInPage({ actor }) {
  const probe = (window.__vrmDebugAll ?? [])[actor] ?? null;
  if (!probe?.vrm) return null;
  const uuid = String(probe.vrm.scene?.uuid ?? '');
  let hash = 2166136261;
  for (const char of uuid) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return {
    rig: probe.controller?.rig ?? null,
    metaVersion: probe.vrm.meta?.metaVersion ?? null,
    modelHash: uuid ? (hash >>> 0).toString(16).slice(0, 8) : null,
  };
}

export function gaitWorkbenchReadyInPage({ actor }) {
  const probe = (window.__vrmDebugAll ?? [])[actor] ?? null;
  const api = window.__vrmGaitWorkbench;
  const humanoid = probe?.vrm?.humanoid ?? null;
  return Boolean(
    api?.schema === '7.8-gait-workbench-global-v1' && probe?.vrm?.scene &&
    probe.vrm.scene.scale?.x > 0 &&
    humanoid?.getNormalizedBoneNode?.('hips') &&
    humanoid?.getNormalizedBoneNode?.('leftFoot') &&
    humanoid?.getNormalizedBoneNode?.('rightFoot'),
  );
}

function parseArgs(argv) {
  const options = {
    cdp: 'http://127.0.0.1:43142', model: null, label: 'v78-gait', mode: 'walk',
    duration: 3000, speed: 0.3, turn: 1.0, stopAfter: 1200, out: null, screenshots: true,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const [key, inline] = argv[i].split('=', 2);
    const value = () => inline ?? argv[++i];
    if (key === '--cdp') options.cdp = value();
    else if (key === '--model') options.model = value();
    else if (key === '--label') options.label = value();
    else if (key === '--mode') options.mode = value();
    else if (key === '--duration') options.duration = Number(value());
    else if (key === '--speed') options.speed = Number(value());
    else if (key === '--turn') options.turn = Number(value());
    else if (key === '--stop-after') options.stopAfter = Number(value());
    else if (key === '--out') options.out = value();
    else if (key === '--no-screenshots') options.screenshots = false;
    else throw new Error(`未知参数：${key}`);
  }
  if (!['walk', 'stop', 'turn'].includes(options.mode)) throw new Error('--mode 仅支持 walk/stop/turn');
  if (!Number.isFinite(options.duration) || options.duration < 500 || options.duration > 30_000) {
    throw new Error('--duration 需在 500..30000ms');
  }
  if (!Number.isFinite(options.speed) || options.speed < 0 || options.speed > 1) {
    throw new Error('--speed 需在 0..1');
  }
  if (!Number.isFinite(options.turn) || Math.abs(options.turn) > 3) throw new Error('--turn 需在 -3..3');
  if (!Number.isFinite(options.stopAfter) || options.stopAfter < 0 || options.stopAfter > options.duration) {
    throw new Error('--stop-after 需在 0..duration');
  }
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

async function ensurePet(browser, model) {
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

function rangeOf(values) {
  const finite = values.filter((v) => typeof v === 'number' && Number.isFinite(v));
  if (!finite.length) return null;
  return { min: Number(Math.min(...finite).toFixed(6)), max: Number(Math.max(...finite).toFixed(6)),
    span: Number((Math.max(...finite) - Math.min(...finite)).toFixed(6)) };
}

function summarize(raw) {
  const samples = raw.samples;
  const snaps = samples.map((s) => s.snapshot).filter((s) => s && typeof s === 'object');
  const finiteBones = samples.every((s) => s.bones && ['hips', 'leftKnee', 'leftFoot', 'rightKnee', 'rightFoot']
    .every((key) => Array.isArray(s.bones[key]) && s.bones[key].length === 3 && s.bones[key].every(Number.isFinite)));
  const knee = (side) => rangeOf(snaps.map((s) => s.kneeBendDeg?.[side]));
  const first = snaps[0] ?? null, last = snaps.at(-1) ?? null;
  let supportChanges = 0;
  for (let i = 1; i < snaps.length; i += 1) {
    const a = snaps[i - 1].support, b = snaps[i].support;
    if (a && b && (a.left !== b.left || a.right !== b.right)) supportChanges += 1;
  }
  const yawChange = first && last && Number.isFinite(first.yaw) && Number.isFinite(last.yaw)
    ? Number((last.yaw - first.yaw).toFixed(5)) : null;
  const stop = raw.mode === 'stop' ? (() => {
    if (raw.commandChangedAtMs === null || raw.stopRequestedAtPage === null) return null;
    const settled = samples.find((s) => s.at >= raw.stopRequestedAtPage &&
      s.snapshot?.speed === 0 && s.snapshot?.support?.left === true && s.snapshot?.support?.right === true);
    return {
      commandChangedAtMs: raw.commandChangedAtMs,
      settleMs: settled ? Number((settled.at - raw.stopRequestedAtPage).toFixed(1)) : null,
      settled: Boolean(settled),
    };
  })() : null;
  const finalSnap = raw.final?.snapshot ?? null;
  const degradedFrames = Math.max(0, ...snaps.map((s) => s.degradedFrames ?? 0));
  const errors = Math.max(0, ...snaps.map((s) => s.errors ?? 0));
  const restUnchanged = Boolean(finalSnap?.rest?.unchanged && finalSnap?.baselineRestored);
  const ok = Boolean(raw.started && snapshotsActive(snaps) && finiteBones &&
    degradedFrames === 0 && errors === 0 && restUnchanged && raw.pageErrors.length === 0);
  return {
    schema: '7.8-gait-workbench-evidence-v1', label: raw.label, modelToken: raw.modelToken,
    model: raw.model ?? null, mode: raw.mode, command: raw.command, status: ok ? 'ok' : 'degraded',
    samples: samples.length, durationMs: raw.durationMs,
    started: raw.started, finiteBones, degradedFrames, errors,
    supportChanges, yawChange, stop,
    kneeBendDeg: { left: knee('left'), right: knee('right') },
    hipsWorldYRange: rangeOf(samples.map((s) => s.bones?.hips?.[1])),
    leftFootWorldYRange: rangeOf(samples.map((s) => s.bones?.leftFoot?.[1])),
    rightFootWorldYRange: rangeOf(samples.map((s) => s.bones?.rightFoot?.[1])),
    rest: {
      hashBefore: raw.initial?.rest?.hash ?? null,
      hashAfter: finalSnap?.rest?.hashAfter ?? null,
      unchanged: finalSnap?.rest?.unchanged ?? null,
      beforeEqualsNow: finalSnap?.rest?.beforeEqualsNow ?? null,
      baselineRestored: finalSnap?.baselineRestored ?? null,
    },
    screenshots: raw.screenshots,
    pageErrors: raw.pageErrors,
  };
}

function snapshotsActive(snaps) {
  return snaps.length > 0 && snaps.every((s) => typeof s.active === 'boolean');
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const { chromium } = await import('playwright');
  const browser = await chromium.connectOverCDP(options.cdp);
  const pageErrors = [];
  try {
    const pet = await ensurePet(browser, options.model);
    const page = pet.page;
    page.on('pageerror', (error) => {
      if (pageErrors.length < 5) pageErrors.push(sanitizeSamplerText(error.message));
    });
    await waitFor(async () => page.evaluate(gaitWorkbenchReadyInPage, { actor: 0 }).catch(() => false),
      45_000, 'gait workbench 就绪');
    await page.waitForTimeout(800);
    const model = await page.evaluate(readGaitModelInPage, { actor: 0 });
    const command = options.mode === 'turn'
      ? { speed: options.speed, turnRate: options.turn }
      : { speed: options.speed, turnRate: 0 };
    const started = await page.evaluate(async (cmd) => {
      return window.__vrmGaitWorkbench.start({ actor: 0, command: cmd, profile: {} });
    }, command);
    const startAt = Date.now();
    const out = path.resolve(options.out ?? path.join(os.tmpdir(),
      `wbfm-v78-gait-${options.label}-${startAt}.json`));
    await mkdir(path.dirname(out), { recursive: true });
    const raw = {
      schema: '7.8-gait-workbench-raw-v1', label: options.label, modelToken: options.model, model,
      mode: options.mode, command, started: Boolean(started?.ok), startAt, commandChangedAtMs: null,
      stopRequestedAtPage: null, initial: null, samples: [], final: null, screenshots: [], pageErrors,
    };
    raw.initial = await page.evaluate(readGaitSampleInPage, { actor: 0 });
    const shotTimes = options.screenshots ? [600, Math.min(1100, options.duration - 200)] : [];
    let shotIndex = 0;
    while (Date.now() - startAt < options.duration) {
      const elapsed = Date.now() - startAt;
      if (options.mode === 'stop' && raw.commandChangedAtMs === null && elapsed >= options.stopAfter) {
        raw.stopRequestedAtPage = await page.evaluate(() => {
          window.__vrmGaitWorkbench.setCommand({ actor: 0, command: { speed: 0, turnRate: 0 } });
          return performance.now();
        });
        raw.commandChangedAtMs = elapsed;
      }
      const sample = await page.evaluate(readGaitSampleInPage, { actor: 0 });
      raw.samples.push(sample);
      while (shotIndex < shotTimes.length && elapsed >= shotTimes[shotIndex]) {
        const file = out.replace(/\.json$/i, `-t${shotTimes[shotIndex]}.png`);
        await page.screenshot({ path: file, type: 'png' }).then(() => raw.screenshots.push(path.basename(file)))
          .catch(() => {});
        shotIndex += 1;
      }
      await page.waitForTimeout(80);
    }
    raw.final = await page.evaluate(() => window.__vrmGaitWorkbench.stop({ actor: 0 }));
    raw.durationMs = Date.now() - startAt;
    const summary = summarize(raw);
    await writeFile(out, `${JSON.stringify(raw, null, 2)}\n`, 'utf8');
    const summaryOut = out.replace(/\.json$/i, '.summary.json');
    await writeFile(summaryOut, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
    console.log(JSON.stringify({ out, summaryOut, ...summary }, null, 2));
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`[v78-gait-workbench] ${sanitizeSamplerText(error?.message ?? error)}`);
    process.exitCode = 1;
  });
}
