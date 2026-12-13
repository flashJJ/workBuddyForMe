#!/usr/bin/env node
/**
 * v7.5 M0 显式验收工装：真实 VRM 根/脚骨世界坐标采样 + 可选 A→B/stop。
 * 不安装时不改移动逻辑；运行结束恢复逻辑原点并移除 rAF。只保存白名单汇总。
 * node scripts/avatar/locomotion-sample.mjs --meeting=<id> --actor=0 --move=straight
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { findUniqueWindow, listWindowIdentities, sanitizeWindowUrl } from '../cdp-window-identity.mjs';
import { computePathMetrics, selectCommandWindow, summarizeLocomotion } from './locomotion-metrics.mjs';
import { analyzeSupportPhase, SUPPORT_SCHEMA } from './locomotion/support-phase.mjs';

export function selectFootVertex(indices, weights, count, footIndex, toeIndex) {
  const selected = [];
  for (let i = 0; i < count; i += 1) {
    for (let k = 0; k < 4; k += 1) {
      const index = indices.getComponent(i, k);
      if (index >= 0 && weights.getComponent(i, k) >= 0.5 &&
        ((footIndex >= 0 && index === footIndex) || (toeIndex >= 0 && index === toeIndex))) {
        selected.push(i);
        break;
      }
    }
  }
  return selected;
}

const MOVES = {
  idle: { x: 0, z: 0, durationMs: 0, beforeMs: 1800, afterMs: 500 },
  straight: { x: 1.0, z: 0.4, durationMs: 1800, beforeMs: 400, afterMs: 700 },
  short: { x: 0.25, z: 0, durationMs: 900, beforeMs: 400, afterMs: 700 },
  stop: { x: 1.0, z: 0.4, durationMs: 4000, stopAfterMs: 700, beforeMs: 400, afterMs: 700 },
  turn: { turnYaw: Math.PI / 2, durationMs: 1400, beforeMs: 400, afterMs: 900 },
};

function parseArgs(argv) {
  const options = { cdp: 'http://127.0.0.1:43122', meeting: null, actor: 0, move: 'straight',
    label: null, out: null, timeoutMs: 60_000, raw: false };
  for (let i = 0; i < argv.length; i += 1) {
    const [key, inline] = argv[i].split('=', 2);
    const value = () => inline ?? argv[++i];
    if (key === '--cdp') options.cdp = value();
    else if (key === '--meeting') options.meeting = value();
    else if (key === '--actor') options.actor = Number(value());
    else if (key === '--move') options.move = value();
    else if (key === '--label') options.label = value();
    else if (key === '--out') options.out = value();
    else if (key === '--raw') options.raw = true;
    else throw new Error(`未知参数 ${key}`);
  }
  if (!options.meeting) throw new Error('必须 --meeting <id>');
  if (!Number.isInteger(options.actor) || options.actor < 0) throw new Error('--actor 非法');
  if (!MOVES[options.move]) throw new Error(`--move 仅支持 ${Object.keys(MOVES).join('/')}`);
  options.label ??= `vrm0-${options.move}`;
  return options;
}

/** 在页面执行；不引用 Node 作用域。 */
export async function runInPage({ actor, move, moveName }) {
  const probes = window.__vrmDebugAll ?? [];
  const probe = probes[actor];
  if (!probe) throw new Error(`缺少 probe[${actor}]，实际 ${probes.length}`);
  const { controller, vrm, three: THREE } = probe;
  const scene = vrm.scene;
  const humanoid = vrm.humanoid;
  const left = humanoid?.getNormalizedBoneNode?.('leftFoot') ?? null;
  const right = humanoid?.getNormalizedBoneNode?.('rightFoot') ?? null;
  const leftToes = humanoid?.getNormalizedBoneNode?.('leftToes') ?? null;
  const rightToes = humanoid?.getNormalizedBoneNode?.('rightToes') ?? null;
  const hips = humanoid?.getNormalizedBoneNode?.('hips') ?? null;
  if (!left || !right) throw new Error('双脚骨能力不完整，停止该模型移动测量');
  // 鞋底候选：只取 foot/toes 原始骨骼最大权重顶点；不是踝骨高度，缺失时为 null。
  const soleSides = { left: [], right: [] };
  const soleMeshes = new Set();
  const world = new THREE.Vector3();
  for (const side of ['left', 'right']) {
    const foot = humanoid.getRawBoneNode?.(`${side}Foot`) ?? null;
    const toes = humanoid.getRawBoneNode?.(`${side}Toes`) ?? null;
    scene.traverse((mesh) => {
      if (!mesh.isSkinnedMesh || !mesh.geometry.getAttribute('skinIndex')) return;
      const skinIndex = mesh.geometry.getAttribute('skinIndex');
      const skinWeight = mesh.geometry.getAttribute('skinWeight');
      const footIndex = foot ? mesh.skeleton.bones.indexOf(foot) : -1;
      const toeIndex = toes ? mesh.skeleton.bones.indexOf(toes) : -1;
      if (footIndex < 0 && toeIndex < 0) return;
      const indices = [];
      for (let i = 0; i < skinIndex.count; i += 1) {
        for (let k = 0; k < 4; k += 1) {
          const index = skinIndex.getComponent(i, k);
          if (index >= 0 && skinWeight.getComponent(i, k) >= 0.5 &&
            ((footIndex >= 0 && index === footIndex) || (toeIndex >= 0 && index === toeIndex))) {
            indices.push(i); break;
          }
        }
      }
      if (indices.length) { soleSides[side].push({ mesh, indices, footIndex, toeIndex }); soleMeshes.add(mesh); }
    });
  }
  const readSole = (side) => {
    const bindings = soleSides[side];
    if (!bindings.length) return { y: null, contact: null };
    let min = Infinity;
    let contact = null;
    for (const { mesh, indices, footIndex, toeIndex } of bindings) {
      const skinIndex = mesh.geometry.getAttribute('skinIndex');
      const skinWeight = mesh.geometry.getAttribute('skinWeight');
      for (const index of indices) {
        mesh.getVertexPosition(index, world);
        world.applyMatrix4(mesh.matrixWorld);
        if (world.y >= min) continue;
        min = world.y;
        let footWeight = 0, toeWeight = 0;
        for (let k = 0; k < 4; k += 1) {
          const bone = skinIndex.getComponent(index, k), weight = skinWeight.getComponent(index, k);
          if (bone === footIndex) footWeight += weight;
          if (bone === toeIndex) toeWeight += weight;
        }
        contact = { p: world.toArray(), mesh: mesh.uuid, vertex: index, footWeight, toeWeight };
      }
    }
    return { y: Number.isFinite(min) ? min : null, contact };
  };
  const uuid = scene.uuid;
  const startedAt = performance.now();
  const clip = () => {
    const action = controller.mixer?.hold?.currentAction
      ?? controller.mixer?.gestureAction ?? controller.mixer?.currentIdleAction ?? null;
    return { clipTime: Number.isFinite(action?.time) ? action.time : null };
  };
  const samples = [];
  const intervals = [];
  const errors = [];
  const read = (node) => {
    if (!node) return null;
    node.getWorldPosition(world);
    return [world.x, world.y, world.z];
  };
  const box = new THREE.Box3().setFromObject(scene);
  const model = { heightM: box.max.y - box.min.y, hipHeightM: read(hips)?.[1] ?? null };
  let raf = 0;
  let lastAt = 0;
  let stopped = false;
  const sample = (now) => {
    if (stopped) return;
    const at = now - startedAt;
    if (lastAt) intervals.push(at - lastAt);
    lastAt = at;
    scene.updateMatrixWorld(true);
    for (const mesh of soleMeshes) mesh.skeleton.update();
    const soleLeft = readSole('left'), soleRight = readSole('right');
    samples.push({ at, simTime: Number.isFinite(controller.clock?.elapsedTime) ? controller.clock.elapsedTime : null,
      ...clip(), scene: { position: scene.position.toArray(), rotation: { y: scene.rotation.y } },
      yaw: scene.rotation.y, leftFoot: read(left), rightFoot: read(right),
      leftToes: read(leftToes), rightToes: read(rightToes),
      soles: { left: soleLeft.y, right: soleRight.y },
      contacts: { left: soleLeft.contact, right: soleRight.contact } });
    raf = requestAnimationFrame(sample);
  };
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  controller.stopStageMove();
  controller.moveStageTo({ x: 0, z: 0 }, { durationMs: 0 });
  controller.setStageFacing(0);
  await sleep(650);
  raf = requestAnimationFrame(sample);
  await sleep(move.beforeMs);
  const commandStartedAt = performance.now() - startedAt;
  if (move.turnYaw !== undefined) controller.setStageFacing(move.turnYaw);
  else if (moveName !== 'idle') controller.moveStageTo({ x: move.x, z: move.z }, { durationMs: move.durationMs });
  const commandEndedAt = commandStartedAt + (move.stopAfterMs ?? move.durationMs);
  if (move.stopAfterMs) {
    await sleep(move.stopAfterMs);
    controller.stopStageMove();
  }
  await sleep((move.stopAfterMs ?? move.durationMs) + move.afterMs);
  stopped = true;
  cancelAnimationFrame(raf);
  const endUuid = scene.uuid;
  const stagePoint = { ...controller.stageMove };
  const moving = controller.pose?.stageMove?.moving ?? null;
  const scale = scene.scale.x;
  controller.stopStageMove();
  controller.moveStageTo({ x: 0, z: 0 }, { durationMs: 0 });
  controller.setStageFacing(0);
  await sleep(100);
  return { samples, frameIntervalsMs: intervals, model, errors, stagePoint, moving,
    command: { startedAt: commandStartedAt, endedAt: commandEndedAt, moveName },
    capability: { worldMatrices: true, leftFoot: true, rightFoot: true, root: true,
      soleLeft: soleSides.left.length > 0, soleRight: soleSides.right.length > 0,
      modelHash: String(uuid).replaceAll('-', '').slice(0, 8) },
    stageGroundY: 0,
    coordinates: { actorScale: scale, baseX: 0, seatX: 0 },
    identity: { actor, uuid, endUuid, probes: probes.length,
      metaVersion: vrm.meta?.metaVersion ?? null, hasLookAt: Boolean(vrm.lookAt) } };
}

export function summarizeSupportPhase(samples, { groundY = null, expectedRootVelocity = null } = {}) {
  const analyze = (side, requireRootMotion) => analyzeSupportPhase(samples, {
    side, groundY, requireRootMotion, ...(expectedRootVelocity ? { expectedRootVelocity } : {}),
  });
  const group = (requireRootMotion) => ({
    left: analyze('left', requireRootMotion), right: analyze('right', requireRootMotion),
  });
  return { schema: SUPPORT_SCHEMA, groundY, groundYSource: groundY === null ? null : 'explicit-stage',
    scope: 'command-window-inclusive-endpoints; pairs-cross-within-selected-window',
    all: group(false), moving: group(true) };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const { chromium } = await import('playwright');
  const browser = await chromium.connectOverCDP(options.cdp);
  const pageErrors = [];
  let page;
  try {
    const windows = await listWindowIdentities(browser);
    const stage = findUniqueWindow(windows, 'stage');
    if (!stage.url.includes(`meeting=${options.meeting}`)) {
      throw new Error(`舞台会议不匹配：${sanitizeWindowUrl(stage.url)}`);
    }
    page = stage.page;
    page.on('pageerror', (error) => { if (pageErrors.length < 8) pageErrors.push(String(error.message).slice(0, 180)); });
    const payload = await page.evaluate(runInPage, { actor: options.actor, move: MOVES[options.move],
      moveName: options.move });
    if (payload.identity.uuid !== payload.identity.endUuid) throw new Error('采样期间模型代际变化，样本作废');
    const move = MOVES[options.move];
    const commandEnd = payload.command.endedAt;
    const settleEnd = commandEnd + (options.move === 'stop' ? 700 : 500);
    const commandSamples = options.move === 'idle' ? payload.samples
      : selectCommandWindow(payload.samples, payload.command.startedAt, commandEnd);
    const settleSamples = options.move === 'idle' ? []
      : selectCommandWindow(payload.samples, commandEnd, settleEnd);
    const partialMove = Boolean(move.stopAfterMs || move.turnYaw !== undefined);
    const knownPoints = move.durationMs && !partialMove ? [{ x: 0, z: 0 }, { x: move.x, z: move.z }] : undefined;
    const report = summarizeLocomotion({ ...payload, samples: commandSamples, label: options.label, role: 'stage', actor: options.actor,
      durationMs: move.durationMs || null, knownPoints, thresholds: payload.thresholds });
    const settlement = computePathMetrics({ samples: settleSamples }, payload.coordinates);
    const supportPhase = summarizeSupportPhase(commandSamples, { groundY: payload.stageGroundY });
    const result = { ...report, identity: payload.identity, stage: { endPoint: payload.stagePoint,
      moving: payload.moving, stopAfterMs: move.stopAfterMs ?? null, settlement,
      targetSemantics: partialMove ? 'partial-move-no-full-target' : 'planned-complete-path' },
      supportPhase, pageErrors,
      valid: pageErrors.length === 0 && payload.identity.uuid === payload.identity.endUuid };
    const out = options.out ?? path.join(process.env.TEMP ?? process.cwd(), `wbfm-v75-${options.move}-${Date.now()}.json`);
    if (options.raw) result.rawSamples = payload.samples;
    await mkdir(path.dirname(path.resolve(out)), { recursive: true });
    await writeFile(path.resolve(out), `${JSON.stringify(result, null, 2)}\n`, 'utf8');
    console.log(JSON.stringify({ out: path.resolve(out), valid: result.valid, identity: result.identity,
      path: result.path, left: result.feet.leftFoot, right: result.feet.rightFoot,
      groundY: result.groundY, pageErrors }, null, 2));
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`[locomotion-sample] ${String(error?.message ?? error).slice(0, 300)}`);
    process.exitCode = 1;
  });
}
