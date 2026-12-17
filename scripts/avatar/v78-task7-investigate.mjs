#!/usr/bin/env node
/**
 * v7.8 Task7 TR-7.3 观感异常排查：只读骨证据 + 同模型 Task3 工装 A/B。
 * 不改产品参数；输出到临时 rawDir。
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  MODELS, ensureIsolatedData, startNextDev, launchElectronApp, getPageByRole,
  openPet, closePet, waitPetReady, reportRoamConfig, waitForMain, getMainState,
  focusMainWindow,
} from './v78-task7-suite.mjs';

const rawDir = process.argv[2] ?? 'D:/caches/temp/wbfm-v78-investigate';
mkdirSync(rawDir, { recursive: true });
const screens = path.join(rawDir, 'screens');
mkdirSync(screens, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function auditCapture(page) {
  return page.evaluate(() => {
    const probe = window.__vrmDebugAll?.[0];
    const ctl = probe?.controller;
    const c = ctl?.roaming ? ctl.roaming.captured : null;
    if (!c) return {
      error: 'no-captured', roamingKeys: ctl?.roaming ? Object.keys(ctl.roaming) : null,
      controllerKeys: ctl ? Object.keys(ctl).filter((k) => k.toLowerCase().includes('roam')) : null,
    };
    const angleDeg = (a, b) => {
      const dot = Math.min(1, Math.abs(a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w));
      return 2 * Math.acos(dot) * 180 / Math.PI;
    };
    const v3 = (v) => v ? { x: v.x, y: v.y, z: v.z } : null;
    const vec = (v) => v ? { x: v.x, y: v.y, z: v.z } : null;
    const nodes = {};
    for (const key of Object.keys(c.nodes)) {
      const node = c.nodes[key];
      const base = c.baselineLocal.get(node);
      if (!node || !base) continue;
      nodes[key] = {
        baselineToCurrentDeg: angleDeg(base.quaternion, node.quaternion),
        positionDelta: node.position.distanceTo(base.position),
        baseLocalQ: { x: base.quaternion.x, y: base.quaternion.y, z: base.quaternion.z, w: base.quaternion.w },
        currentLocalQ: { x: node.quaternion.x, y: node.quaternion.y, z: node.quaternion.z, w: node.quaternion.w },
        baseLocalPos: vec(base.position), currentLocalPos: vec(node.position),
        worldPos: v3(node.getWorldPosition(node.position.clone())),
      };
    }
    return {
      rig: c.rig, origin: vec(c.origin), leftAxis: vec(c.leftAxis), forwardAxis: vec(c.forwardAxis),
      hipsBaseWorld: vec(c.hipsBaseWorld), standingHipHeight: c.standingHipHeight,
      sceneRotationY: ctl?.scene?.rotation?.y ?? null,
      roaming: ctl?.roaming?.snapshot?.() ?? null,
      nodes,
    };
  });
}

async function sampleBones(page) {
  return page.evaluate(() => {
    const probe = window.__vrmDebugAll?.[0];
    const ctl = probe?.controller;
    const vrm = probe?.vrm;
    const c = ctl?.roaming?.captured;
    const humanoid = vrm?.humanoid;
    const vec = (v) => v ? { x: v.x, y: v.y, z: v.z } : null;
    const world = (name) => {
      const node = humanoid?.getNormalizedBoneNode?.(name);
      if (!node) return null;
      return vec(node.getWorldPosition(node.position.clone()));
    };
    const angleAt = (a, b, cPoint) => {
      if (!a || !b || !cPoint) return null;
      const u = { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
      const v = { x: cPoint.x - b.x, y: cPoint.y - b.y, z: cPoint.z - b.z };
      const dot = u.x * v.x + u.y * v.y + u.z * v.z;
      const nu = Math.hypot(u.x, u.y, u.z), nv = Math.hypot(v.x, v.y, v.z);
      if (!(nu > 0 && nv > 0)) return null;
      return Math.acos(Math.max(-1, Math.min(1, dot / (nu * nv)))) * 180 / Math.PI;
    };
    const legs = {};
    const arms = {};
    for (const side of ['left', 'right']) {
      const hip = world(`${side}UpperLeg`);
      const knee = world(`${side}LowerLeg`);
      const ankle = world(`${side}Foot`);
      legs[side] = {
        hip, knee, ankle, kneeInteriorDeg: angleAt(hip, knee, ankle),
        hipKneeDist: hip && knee ? Math.hypot(hip.x - knee.x, hip.y - knee.y, hip.z - knee.z) : null,
        kneeAnkleDist: knee && ankle ? Math.hypot(knee.x - ankle.x, knee.y - ankle.y, knee.z - ankle.z) : null,
      };
      const shoulder = world(`${side}UpperArm`);
      const elbow = world(`${side}LowerArm`);
      const hand = world(`${side}Hand`);
      arms[side] = {
        shoulder, elbow, hand,
        elbowInteriorDeg: angleAt(shoulder, elbow, hand),
        shoulderElbowDist: shoulder && elbow ? Math.hypot(shoulder.x - elbow.x, shoulder.y - elbow.y, shoulder.z - elbow.z) : null,
        elbowHandDist: elbow && hand ? Math.hypot(elbow.x - hand.x, elbow.y - hand.y, elbow.z - hand.z) : null,
      };
    }
    return {
      at: performance.now(),
      roaming: ctl?.roaming?.snapshot?.() ?? null,
      sceneRotationY: ctl?.scene?.rotation?.y ?? null,
      pose: (() => { try { const s = probe?.spatialDebug?.(); return { effectiveBodyYaw: s?.effectiveBodyYaw, rootYaw: s?.rootYaw, delta: s?.delta, decision: s?.decision }; } catch { return null; } })(),
      frame: ctl?.frameDebug ? ctl.frameDebug : null,
      legs, arms,
      capture: ctl?.roaming?.captured ? {
        rig: ctl.roaming.captured.rig, forwardAxis: vec(ctl.roaming.captured.forwardAxis),
        leftAxis: vec(ctl.roaming.captured.leftAxis),
        baselineFootWorldQuat: ctl.roaming.captured.baselineFootWorldQuat,
      } : null,
    };
  });
}

async function shot(page, name) {
  try { await page.screenshot({ path: path.join(screens, `${name}.png`), type: 'png' }); } catch { /* ignore */ }
}

const next = await startNextDev({ dataRoot: ensureIsolatedData(rawDir), rawDir });
let electron = null;
const result = { at: new Date().toISOString(), models: {} };
try {
  electron = await launchElectronApp({
    dataRoot: ensureIsolatedData(rawDir), userDataDir: path.join(rawDir, 'user-data'), rawDir, label: 'investigate',
  });
  const { app } = electron;
  const main = await getPageByRole(app, 'main', 90_000);
  for (const model of MODELS) {
    const key = model.short;
    result.models[key] = { audit: null, product: [], workbench: [], pageErrors: [] };
    let page = await openPet(app, main.page, model.token);
    page.on('pageerror', (error) => result.models[key].pageErrors.push(String(error?.message ?? error)));
    await waitPetReady(page, { expectRig: model.expectRig });
    await sleep(1500);
    await focusMainWindow(app);
    result.models[key].audit = await auditCapture(page);
    await shot(page, `${key}-idle`);

    await reportRoamConfig(page, { enabled: true, pausePolicy: 'conservative' });
    await waitForMain(app, (s) => ['moving', 'dwelling'].includes(s.manager?.roam?.state), 8000, 'roam');
    for (let i = 0; i < 24; i += 1) {
      await sleep(110);
      const sample = await sampleBones(page);
      result.models[key].product.push(sample);
      if (i === 5 || i === 11 || i === 17) await shot(page, `${key}-product-${i}`);
    }
    await reportRoamConfig(page, { enabled: false });
    await sleep(1200);

    // Task3 工装 A/B：同一当前模型，arms/spine 不让位，single-pass 手动步进
    const started = await page.evaluate(() => {
      const api = window.__vrmGaitWorkbench;
      if (!api) return { ok: false, reason: 'no-api' };
      return api.start({
        actor: 0, command: { speed: 0.3, turnRate: 0 }, profile: {}, manualStep: true,
        stubActivity: {}, renderMode: 'single-pass',
      });
    });
    result.models[key].workbenchStart = started;
    if (started?.ok) {
      for (let i = 0; i < 24; i += 1) {
        await page.evaluate((dt) => {
          window.__vrmGaitWorkbench?.advance?.({ actor: 0, command: { speed: 0.3, turnRate: 0 }, dt });
        }, 0.05);
        await sleep(60);
        const sample = await sampleBones(page);
        result.models[key].workbench.push(sample);
        if (i === 5 || i === 11 || i === 17) await shot(page, `${key}-workbench-${i}`);
      }
      await page.evaluate(() => window.__vrmGaitWorkbench?.stop?.({ actor: 0 }));
    }
    await closePet(app, main.page);
    await sleep(500);
    page = null;
  }
  await writeFileSync(path.join(rawDir, 'investigate.json'), JSON.stringify(result, null, 2), 'utf8');
  const summary = {};
  for (const [key, m] of Object.entries(result.models)) {
    const auditNodes = m.audit?.nodes ?? {};
    const baselineDeltas = Object.fromEntries(Object.entries(auditNodes)
      .filter(([name]) => ['hips', 'spine', 'leftUpperLeg', 'rightUpperLeg', 'leftLowerLeg', 'rightLowerLeg', 'leftFoot', 'rightFoot', 'leftUpperArm', 'rightUpperArm'].includes(name))
      .map(([name, v]) => [name, { deg: Number(v.baselineToCurrentDeg.toFixed(2)), pos: Number(v.positionDelta.toFixed(4)) }]));
    const firstProduct = m.product[11];
    const firstBench = m.workbench[11];
    summary[key] = {
      rig: m.audit?.rig, axes: { forward: m.audit?.forwardAxis, left: m.audit?.leftAxis }, baselineDeltas,
      auditError: m.audit?.error ?? null, pageErrors: m.pageErrors,
      product: firstProduct ? {
        phase: firstProduct.roaming?.phase, speed: firstProduct.roaming?.speed, yaw: firstProduct.roaming?.yaw,
        sceneY: firstProduct.sceneRotationY, legs: firstProduct.legs, arms: firstProduct.arms,
      } : null,
      workbench: firstBench ? {
        phase: firstBench.roaming?.phase, speed: firstBench.roaming?.speed, yaw: firstBench.roaming?.yaw,
        sceneY: firstBench.sceneRotationY, legs: firstBench.legs, arms: firstBench.arms,
      } : null,
    };
  }
  await writeFileSync(path.join(rawDir, 'investigate-summary.json'), JSON.stringify(summary, null, 2), 'utf8');
  console.log(JSON.stringify(summary, null, 2));
} finally {
  try { await electron?.app?.close(); } catch { /* ignore */ }
  await next.stop();
}
