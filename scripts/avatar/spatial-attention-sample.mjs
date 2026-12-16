#!/usr/bin/env node
/**
 * v7.7 Task 5 TR-5.4：只读空间注意力采样（与 idle-presence-sample 共用唯一 role=pet 选窗）。
 * 无 VRM / 无头骨 / 无 lookAt 时能力字段保持 null 且 status=degraded，不用 0 冒充。
 *
 * 用法（先启动隔离 Electron dev 并打开 /pet）：
 *   node scripts/avatar/spatial-attention-sample.mjs --cdp=http://127.0.0.1:43142 --duration=3000
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { listWindowIdentities, findUniqueWindow } from '../cdp-window-identity.mjs';
import { sanitizeSamplerText } from './idle-presence-sample.mjs';

export const SPATIAL_SAMPLE_SCHEMA = '7.7-spatial-attention-v1';

function finiteOrNull(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function normalizeCapability(input) {
  const source = input && typeof input === 'object' ? input : {};
  const foot = source.footBones && typeof source.footBones === 'object'
    ? { left: Boolean(source.footBones.left), right: Boolean(source.footBones.right) }
    : null;
  return {
    probeAvailable: source.probeAvailable === true,
    vrm: source.vrm === true,
    rig: typeof source.rig === 'string' ? source.rig.slice(0, 32) : null,
    lookAt: typeof source.lookAt === 'boolean' ? source.lookAt : null,
    headBone: typeof source.headBone === 'boolean' ? source.headBone : null,
    neckBone: typeof source.neckBone === 'boolean' ? source.neckBone : null,
    footBones: foot,
    modelHash: typeof source.modelHash === 'string' && /^[0-9a-f]{1,8}$/.test(source.modelHash)
      ? source.modelHash : null,
    actors: Number.isInteger(source.actors) && source.actors >= 0 ? source.actors : null,
  };
}

function normalizeDecision(decision) {
  if (!decision || typeof decision !== 'object') return null;
  return {
    attentionId: typeof decision.attentionId === 'string' ? decision.attentionId.slice(0, 64) : null,
    generation: finiteOrNull(decision.generation),
    expiresAt: finiteOrNull(decision.expiresAt),
    bodyYawTarget: finiteOrNull(decision.bodyYawTarget),
    remainingHeadYaw: finiteOrNull(decision.remainingHeadYaw),
    remainingHeadPitch: finiteOrNull(decision.remainingHeadPitch),
    spineYaw: finiteOrNull(decision.spineYaw),
    gazeWeight: finiteOrNull(decision.gazeWeight),
    capability: typeof decision.capability === 'string' ? decision.capability.slice(0, 16) : null,
    explicitFaceAway: typeof decision.explicitFaceAway === 'boolean' ? decision.explicitFaceAway : null,
    movementYaw: finiteOrNull(decision.movementYaw),
  };
}

function normalizePair(value) {
  if (!value || typeof value !== 'object') return null;
  return { yaw: finiteOrNull(value.yaw), pitch: finiteOrNull(value.pitch) };
}

function normalizeHeadOverlay(input) {
  if (!input || typeof input !== 'object') return null;
  const gaze = Array.isArray(input.gazeTarget) && input.gazeTarget.length === 3 &&
    input.gazeTarget.every((value) => typeof value === 'number' && Number.isFinite(value))
    ? [input.gazeTarget[0], input.gazeTarget[1], input.gazeTarget[2]] : null;
  return {
    headYaw: finiteOrNull(input.headYaw),
    headPitch: finiteOrNull(input.headPitch),
    spineYaw: finiteOrNull(input.spineYaw),
    eyeSaccade: normalizePair(input.eyeSaccade),
    headSaccade: normalizePair(input.headSaccade),
    lookAt: typeof input.lookAt === 'boolean' ? input.lookAt : null,
    gazeTarget: gaze,
  };
}

function normalizeRest(input) {
  if (!input || typeof input !== 'object') return null;
  const bones = Number.isInteger(input.bones) && input.bones >= 0 ? input.bones : null;
  const hash = typeof input.hash === 'string' && /^[0-9a-f]{8}$/.test(input.hash) ? input.hash : null;
  return { bones, hash, drift: finiteOrNull(input.drift) };
}

function normalizeArm(input) {
  if (!input || typeof input !== 'object') return null;
  const vec = (value) => Array.isArray(value) && value.length === 3 &&
    value.every((item) => typeof item === 'number' && Number.isFinite(item))
    ? [value[0], value[1], value[2]] : null;
  return {
    frameId: Number.isInteger(input.frameId) && input.frameId >= 0 ? input.frameId : null,
    yaw: finiteOrNull(input.yaw),
    upper: vec(input.upper),
    lower: vec(input.lower),
  };
}

function normalizeBoneAngle(input) {
  if (!input || typeof input !== 'object') return null;
  const quat = Array.isArray(input.quat) && input.quat.length === 4 &&
    input.quat.every((value) => typeof value === 'number' && Number.isFinite(value))
    ? [input.quat[0], input.quat[1], input.quat[2], input.quat[3]] : null;
  return { yaw: finiteOrNull(input.yaw), pitch: finiteOrNull(input.pitch), roll: finiteOrNull(input.roll), quat };
}

function normalizeBoneComposite(input) {
  if (!input || typeof input !== 'object') return null;
  const chain = input.chain && typeof input.chain === 'object'
    ? {
      yaw: finiteOrNull(input.chain.yaw),
      pitch: finiteOrNull(input.chain.pitch),
      roll: finiteOrNull(input.chain.roll),
    } : null;
  return {
    head: normalizeBoneAngle(input.head),
    neck: normalizeBoneAngle(input.neck),
    spine: normalizeBoneAngle(input.spine),
    chain,
  };
}

function normalizeSample(row) {
  const spatial = row?.spatial && typeof row.spatial === 'object' ? row.spatial : null;
  return {
    at: finiteOrNull(row?.at),
    spatial: spatial ? {
      frameId: finiteOrNull(spatial.frameId),
      attentionYaw: finiteOrNull(spatial.attentionYaw),
      movementYaw: finiteOrNull(spatial.movementYaw),
      turnYaw: finiteOrNull(spatial.turnYaw),
      sceneFacingCurrent: finiteOrNull(spatial.sceneFacingCurrent),
      sceneFacingLock: finiteOrNull(spatial.sceneFacingLock),
      rootYaw: finiteOrNull(spatial.rootYaw),
      delta: finiteOrNull(spatial.delta),
      effectiveBodyYaw: finiteOrNull(spatial.effectiveBodyYaw),
      parentWorldYaw: finiteOrNull(spatial.parentWorldYaw),
      sceneRotationY: finiteOrNull(spatial.sceneRotationY),
      decision: normalizeDecision(spatial.decision),
      head: normalizeHeadOverlay(spatial.headOverlay),
      rest: normalizeRest(spatial.rest),
      arm: normalizeArm(spatial.arm),
      boneComposite: normalizeBoneComposite(spatial.boneComposite),
    } : null,
  };
}

export function summarizeSpatialSample(payload = {}) {
  const capability = normalizeCapability(payload.capability);
  const rawSamples = Array.isArray(payload.samples) ? payload.samples.slice(0, 600) : [];
  const samples = rawSamples.map(normalizeSample);
  const withSpatial = samples.filter((row) => row.spatial?.frameId !== null && row.spatial?.frameId !== undefined);
  const frames = withSpatial.map((row) => row.spatial.frameId).filter(Number.isFinite);
  // scene 回读应与 effectiveBodyYaw（含 VRM0 baseSceneRotationY=π）一致；字段名沿用旧契约。
  const gaps = withSpatial
    .map((row) => {
      const scene = row.spatial.sceneRotationY;
      const reference = Number.isFinite(row.spatial.effectiveBodyYaw)
        ? row.spatial.effectiveBodyYaw
        : row.spatial.delta;
      return Number.isFinite(scene) && Number.isFinite(reference) ? Math.abs(scene - reference) : null;
    })
    .filter((value) => value !== null);
  const capabilities = [...new Set(samples
    .map((row) => row.spatial?.decision?.capability)
    .filter((value) => typeof value === 'string'))];
  const maxAbs = (key) => {
    const values = withSpatial
      .map((row) => row.spatial.head?.[key])
      .filter((value) => typeof value === 'number' && Number.isFinite(value));
    return values.length ? Number(Math.max(...values.map(Math.abs)).toFixed(5)) : null;
  };
  const headSamples = withSpatial.filter((row) => row.spatial.head !== null).map((row) => row.spatial.head);
  const restSamples = withSpatial.map((row) => row.spatial.rest).filter((rest) => rest !== null);
  const restHashes = [...new Set(restSamples.map((rest) => rest.hash).filter((hash) => hash !== null))];
  const restDrifts = restSamples.map((rest) => rest.drift).filter((drift) => drift !== null);
  const firstRest = restSamples[0] ?? null;
  const finalRest = [...restSamples].reverse().find((rest) => rest.hash !== null) ?? null;
  const parentYaws = withSpatial
    .map((row) => row.spatial.parentWorldYaw)
    .filter((value) => value !== null);
  const boneComposites = withSpatial
    .map((row) => row.spatial.boneComposite)
    .filter((bone) => bone !== null);
  const boneMaxAbs = (pick) => {
    const values = boneComposites.map(pick).filter((value) => typeof value === 'number' && Number.isFinite(value));
    return values.length ? Number(Math.max(...values.map(Math.abs)).toFixed(5)) : null;
  };
  const armRows = withSpatial.filter((row) => row.spatial.arm !== null);
  const armFrameRows = armRows.filter((row) => row.spatial.arm.frameId !== null && row.spatial.frameId !== null);
  const armYawRows = armRows.filter((row) => row.spatial.arm.yaw !== null && row.spatial.delta !== null);
  const timestamps = samples.map((row) => row.at).filter(Number.isFinite);
  const durationMs = timestamps.length >= 2 ? Math.round(timestamps.at(-1) - timestamps[0]) : null;
  const status = capability.vrm && capability.lookAt !== false && capability.headBone !== false ? 'ok' : 'degraded';
  return {
    schema: SPATIAL_SAMPLE_SCHEMA,
    label: typeof payload.label === 'string' ? payload.label.slice(0, 64) : null,
    role: typeof payload.role === 'string' ? payload.role.slice(0, 16) : null,
    buildId: /^[\w:.-]{1,128}$/.test(payload.buildId ?? '') ? payload.buildId : null,
    status,
    capability,
    durationMs,
    summary: {
      sampleCount: samples.length,
      spatialSampleCount: withSpatial.length,
      frameStart: frames.length ? frames[0] : null,
      frameEnd: frames.length ? frames.at(-1) : null,
      frameAdvance: frames.length >= 2 ? frames.at(-1) - frames[0] : null,
      maxSceneDeltaGap: gaps.length ? Number(Math.max(...gaps).toFixed(5)) : null,
      attentionCapabilities: capabilities,
      head: {
        samples: headSamples.length,
        maxAbsHeadYaw: maxAbs('headYaw'),
        maxAbsHeadPitch: maxAbs('headPitch'),
        maxAbsSpineYaw: maxAbs('spineYaw'),
        gazeTargetSamples: headSamples.filter((head) => Array.isArray(head.gazeTarget)).length,
      },
      rest: {
        samples: restSamples.length,
        bones: firstRest?.bones ?? null,
        initialHash: firstRest?.hash ?? null,
        finalHash: finalRest?.hash ?? null,
        distinctHashes: restHashes.slice(0, 16),
        distinctHashCount: restHashes.length,
        maxDrift: restDrifts.length ? Number(Math.max(...restDrifts).toFixed(5)) : null,
      },
      parentWorld: {
        samples: parentYaws.length,
        distinct: [...new Set(parentYaws.map((value) => Number(value.toFixed(6))))].slice(0, 16),
        maxAbs: parentYaws.length ? Number(Math.max(...parentYaws.map(Math.abs)).toFixed(6)) : null,
      },
      boneComposite: {
        samples: boneComposites.length,
        quatCoverage: boneComposites.filter((bone) => bone.head?.quat && bone.neck?.quat && bone.spine?.quat).length,
        maxAbsHeadYaw: boneMaxAbs((bone) => bone.head?.yaw),
        maxAbsHeadPitch: boneMaxAbs((bone) => bone.head?.pitch),
        maxAbsNeckYaw: boneMaxAbs((bone) => bone.neck?.yaw),
        maxAbsSpineYaw: boneMaxAbs((bone) => bone.spine?.yaw),
        maxAbsChainYaw: boneMaxAbs((bone) => bone.chain?.yaw),
        maxAbsChainPitch: boneMaxAbs((bone) => bone.chain?.pitch),
        maxAbsChainRoll: boneMaxAbs((bone) => bone.chain?.roll),
      },
      arm: {
        samples: armRows.length,
        frameIdChecked: armFrameRows.length,
        frameIdMismatches: armFrameRows.length
          ? armFrameRows.filter((row) => row.spatial.arm.frameId !== row.spatial.frameId).length : null,
        yawChecked: armYawRows.length,
        yawMismatches: armYawRows.length
          ? armYawRows.filter((row) => Math.abs(row.spatial.arm.yaw - row.spatial.delta) > 1e-6).length : null,
        maxArmYawError: armYawRows.length
          ? Number(Math.max(...armYawRows.map((row) => Math.abs(row.spatial.arm.yaw - row.spatial.delta))).toFixed(7)) : null,
      },
      final: samples.length ? samples.at(-1) : null,
    },
    samples,
    pageErrors: (Array.isArray(payload.pageErrors) ? payload.pageErrors : []).slice(0, 5).map(sanitizeSamplerText),
  };
}

// 以下函数经 Playwright 序列化后在页面执行，不能引用 Node 作用域变量。
export function readSpatialCapabilityInPage({ actor }) {
  const probes = window.__vrmDebugAll ?? [];
  const probe = probes[actor] ?? null;
  if (!probe || !probe.vrm) {
    return {
      probeAvailable: Boolean(probe), vrm: false,
      rig: probe?.controller?.rig ?? null, lookAt: null, headBone: null, neckBone: null,
      footBones: null, modelHash: null, actors: probes.length,
    };
  }
  const humanoid = probe.vrm.humanoid;
  const bone = (name) => Boolean(humanoid?.getNormalizedBoneNode?.(name));
  const uuid = String(probe.vrm.scene?.uuid ?? '');
  let hash = 2166136261;
  for (const char of uuid) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return {
    probeAvailable: true, vrm: true, rig: probe.controller?.rig ?? null,
    lookAt: Boolean(probe.vrm.lookAt), headBone: bone('head'), neckBone: bone('neck'),
    footBones: { left: bone('leftFoot'), right: bone('rightFoot') },
    modelHash: uuid ? (hash >>> 0).toString(16).slice(0, 8) : null, actors: probes.length,
  };
}

export function readSpatialSampleInPage({ actor }) {
  const probe = (window.__vrmDebugAll ?? [])[actor] ?? null;
  const spatial = typeof probe?.spatialDebug === 'function' ? probe.spatialDebug() : null;
  return { at: Date.now(), spatial: spatial && typeof spatial === 'object' ? spatial : null };
}

function parseArgs(argv) {
  const options = { cdp: 'http://127.0.0.1:43142', label: 'spatial', duration: 3000, interval: 100, actor: 0, out: null };
  for (let i = 0; i < argv.length; i += 1) {
    const [key, inline] = argv[i].split('=', 2);
    const value = () => inline ?? argv[++i];
    if (key === '--cdp') options.cdp = value();
    else if (key === '--label') options.label = value();
    else if (key === '--duration') options.duration = Number(value());
    else if (key === '--interval') options.interval = Number(value());
    else if (key === '--actor') options.actor = Number(value());
    else if (key === '--out') options.out = value();
    else throw new Error(`未知参数：${key}`);
  }
  if (!Number.isFinite(options.duration) || options.duration < 200 || options.duration > 60_000) {
    throw new Error('--duration 需在 200..60000ms');
  }
  if (!Number.isFinite(options.interval) || options.interval < 50 || options.interval > 5000) {
    throw new Error('--interval 需在 50..5000ms');
  }
  if (!Number.isInteger(options.actor) || options.actor < 0) throw new Error('--actor 必须是非负整数');
  return options;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const { chromium } = await import('playwright');
  const browser = await chromium.connectOverCDP(options.cdp);
  const pageErrors = [];
  let page;
  try {
    const windows = await listWindowIdentities(browser);
    const target = findUniqueWindow(windows, 'pet');
    page = target.page;
    page.on('pageerror', (error) => {
      if (pageErrors.length < 5) pageErrors.push(sanitizeSamplerText(error.message));
    });
    const capability = await page.evaluate(readSpatialCapabilityInPage, { actor: options.actor });
    const buildId = await page.evaluate(() =>
      /^[\w:.-]{1,128}$/.test(window.__NEXT_DATA__?.buildId ?? '') ? window.__NEXT_DATA__.buildId : null)
      .catch(() => null);
    const samples = [];
    const startedAt = Date.now();
    while (Date.now() - startedAt < options.duration) {
      const sample = await page.evaluate(readSpatialSampleInPage, { actor: options.actor }).catch((error) => {
        if (pageErrors.length < 5) pageErrors.push(sanitizeSamplerText(error?.message ?? error));
        return null;
      });
      if (sample) samples.push(sample);
      await page.waitForTimeout(options.interval);
    }
    const report = summarizeSpatialSample({
      label: options.label, role: target.role, buildId, capability, samples, pageErrors,
    });
    const out = options.out ?? path.join(process.env.TEMP ?? process.cwd(), `wbfm-spatial-${Date.now()}.json`);
    await mkdir(path.dirname(path.resolve(out)), { recursive: true });
    await writeFile(path.resolve(out), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    console.log(JSON.stringify({ out: path.resolve(out), ...report }, null, 2));
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`[spatial-attention] ${String(error?.message ?? error).slice(0, 240)}`);
    process.exitCode = 1;
  });
}
