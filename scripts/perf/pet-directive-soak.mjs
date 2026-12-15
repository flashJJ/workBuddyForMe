/* global WebSocket */
/**
 * v7.71 桌宠 directive 操作型 soak：真实 Electron CDP + 主窗 IPC。
 *
 * 每轮：VRMA loop/once → 精确取消或自然结束 → 可选茶杯 attach/resize/detach
 * → 检查 clip/activities/claims/props，并采样 heap/DOM/GPU 资源。
 * 不负责启动/停止 dev，也不做换模型、开关窗、漫游或 VRM0/Live2D 结论。
 *
 * 用法（先启动隔离 desktop dev，并打开 /pet）：
 *   node scripts/perf/pet-directive-soak.mjs --asset-id vrma:<uuid> --cycles 6 --prop-every 1
 *   node scripts/perf/pet-directive-soak.mjs --asset-id vrma:<uuid> --duration-min 30
 */
import fs from 'node:fs';
import path from 'node:path';

const SLEEP = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function parseArgs(argv) {
  const args = {
    port: Number(process.env.WBFM_DEBUG_PORT ?? 43142),
    model: null,
    assetId: null,
    legacyAssetId: null,
    durationMin: 30,
    cycles: 0,
    onceEvery: 5,
    propEvery: 5,
    pauseMs: 300,
    settleMs: 3000,
    timeoutMs: 40_000,
    out: path.resolve('.tmp/pet-directive-soak.jsonl'),
  };
  let i = 0;
  const value = () => argv[++i];
  for (; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--port') args.port = Number(value(i));
    else if (arg === '--model') args.model = value(i);
    else if (arg === '--asset-id') args.assetId = value(i);
    else if (arg === '--legacy-asset-id') args.legacyAssetId = value(i);
    else if (arg === '--duration-min') args.durationMin = Number(value(i));
    else if (arg === '--cycles') args.cycles = Number(value(i));
    else if (arg === '--once-every') args.onceEvery = Number(value(i));
    else if (arg === '--prop-every') args.propEvery = Number(value(i));
    else if (arg === '--pause-ms') args.pauseMs = Number(value(i));
    else if (arg === '--settle-ms') args.settleMs = Number(value(i));
    else if (arg === '--out') args.out = path.resolve(value(i));
    else if (arg === '--help' || arg === '-h') {
      console.log('用法见文件头；必填 --asset-id');
      process.exit(0);
    } else throw new Error(`未知参数: ${arg}`);
  }
  if (!args.assetId) throw new Error('缺少 --asset-id');
  if (!Number.isFinite(args.port) || !Number.isFinite(args.durationMin)) throw new Error('端口/时长非法');
  return args;
}

class Cdp {
  constructor(target) {
    this.ws = new WebSocket(target.webSocketDebuggerUrl);
    this.nextId = 1;
    this.pending = new Map();
  }

  async open() {
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      const pending = message.id ? this.pending.get(message.id) : null;
      if (!pending) return;
      this.pending.delete(message.id);
      if (message.error) pending.reject(new Error(`${pending.method}: ${message.error.message}`));
      else pending.resolve(message.result);
    });
    return this;
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', {
      expression, returnByValue: true, awaitPromise: true,
    });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description ?? 'Runtime.evaluate failed');
    }
    return result.result?.value;
  }

  close() { this.ws.close(); }
}

async function targets(port) {
  const list = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json());
  return {
    main: list.find((item) => item.type === 'page' && item.url.includes('/chat')),
    pet: list.find((item) => item.type === 'page' && item.url.includes('/pet?')),
  };
}

async function waitFor(check, label, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    last = await check();
    if (last) return last;
    await SLEEP(250);
  }
  throw new Error(`等待超时: ${label}; last=${JSON.stringify(last)}`);
}

const PET_STATE = `(() => {
  const c = window.__vrmDebug?.controller;
  const d = window.__petDirectiveDebug?.snapshot();
  const s = window.__vrmDebug?.state?.();
  return {
    hasClip: Boolean(c?.mixer?.hasDirectiveClip),
    clipKey: c?.mixer?.directiveClipId ?? null,
    motionId: c?.mixer?.directiveMotionId ?? null,
    phase: s?.phase ?? null,
    scriptMotion: s?.scriptMotion ?? null,
    holding: Boolean(s?.holding),
    props: s?.props ?? null,
    seat: s?.seat ?? null,
    frames: s?.frames ?? null,
    resources: window.__vrmDebug?.resources?.() ?? null,
    heapMB: performance.memory ? Number((performance.memory.usedJSHeapSize / 1048576).toFixed(1)) : null,
    domNodes: document.getElementsByTagName('*').length,
    activities: d?.activities?.length ?? null,
    claims: d?.session?.claims?.length ?? null,
    errors: window.__soakErrors ?? [],
  };
})()`;

async function perform(main, request) {
  return main.evaluate(`(async () => await window.wbfm.pet.perform(${JSON.stringify(request)}))()`);
}

async function cancel(main, requestId) {
  return main.evaluate(`(async () => await window.wbfm.pet.cancelDirective(${JSON.stringify(requestId)}))()`);
}

async function snapshot(pet) { return pet.evaluate(PET_STATE); }

async function wakePet(pet) {
  await pet.evaluate(`(() => {
    for (const type of ['pointermove', 'pointerdown', 'pointerup']) {
      dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: 420, clientY: 520, pointerId: 1 }));
    }
  })()`);
}

async function assertClean(pet, context) {
  const state = await snapshot(pet);
  const problems = [];
  if (state.hasClip) problems.push(`directive clip残留 ${state.clipKey}`);
  if ((state.activities ?? 0) > 0) problems.push(`activities=${state.activities}`);
  if ((state.claims ?? 0) > 0) problems.push(`claims=${state.claims}`);
  if (state.props?.hold) problems.push(`hold残留 ${JSON.stringify(state.props.hold)}`);
  if ((state.props?.ids?.length ?? 0) > 0) problems.push(`props ids=${state.props.ids.join(',')}`);
  if (state.props?.pending?.length) problems.push(`props pending=${state.props.pending.join(',')}`);
  if (problems.length) throw new Error(`${context}: ${problems.join('; ')}`);
  return state;
}

function summarize(records, startedAt) {
  const resources = records.map((r) => r.resources).filter(Boolean);
  const maxResource = (key) => Math.max(0, ...resources.map((r) => r[key] ?? 0));
  const heaps = records.map((r) => r.heapMB).filter((v) => v !== null);
  return {
    at: new Date().toISOString(),
    durationMin: Number(((Date.now() - startedAt) / 60000).toFixed(2)),
    cycles: records.length,
    onceCycles: records.filter((r) => r.mode === 'once').length,
    propCycles: records.filter((r) => r.propCycle).length,
    resourceFirst: resources[0] ?? null,
    resourceLast: resources.at(-1) ?? null,
    resourcePeak: resources.length ? {
      geometries: maxResource('geometries'), textures: maxResource('textures'), programs: maxResource('programs'),
    } : null,
    heapFirstMB: heaps[0] ?? null,
    heapLastMB: heaps.at(-1) ?? null,
    heapPeakMB: heaps.length ? Math.max(...heaps) : null,
    errors: records.at(-1)?.errors ?? [],
    note: '资源趋势不直接判泄漏；每轮 clip/activity/claim/prop 残留为硬失败。未覆盖换模型/开关窗/漫游/VRM0/Live2D。',
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  let { main: mainTarget, pet: petTarget } = await targets(args.port);
  if (!mainTarget) throw new Error('主窗 /chat target 缺失');
  const main = await new Cdp(mainTarget).open();
  if (!petTarget) {
    if (!args.model) throw new Error('桌宠未打开；请先打开 /pet，或传 --model <modelId>');
    await main.evaluate(`(async () => await window.wbfm.pet.open(${JSON.stringify(args.model)}))()`);
    await SLEEP(8000);
    petTarget = (await targets(args.port)).pet;
  }
  if (!petTarget) throw new Error('桌宠 /pet target 缺失');
  const pet = await new Cdp(petTarget).open();
  await pet.send('Runtime.enable');
  await pet.evaluate(`(() => {
    window.__soakErrors = [];
    const push = (kind, message) => {
      window.__soakErrors.push({ kind, message: String(message).slice(0, 240) });
      if (window.__soakErrors.length > 20) window.__soakErrors.shift();
    };
    addEventListener('error', (e) => push('error', e.message));
    addEventListener('unhandledrejection', (e) => push('rejection', e.reason?.message ?? e.reason));
    for (const type of ['pointermove', 'pointerdown', 'pointerup']) {
      dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: 420, clientY: 520, pointerId: 1 }));
    }
    return true;
  })()`);
  await waitFor(async () => pet.evaluate(`(() => ({
    debug: Boolean(window.__petDirectiveDebug),
    play: typeof window.__vrmDebug?.controller?.playVrmaDirective === 'function',
    claims: window.__petDirectiveDebug?.snapshot()?.session?.claims?.length ?? -1,
  }))()`).then((v) => v.debug && v.play && v.claims === 0), 'pet directive ready', 60_000);
  // VRM humanoid 先于 rig 上报/effect 接线出现；给首帧和能力注册一个稳定窗口。
  await SLEEP(args.settleMs);

  fs.mkdirSync(path.dirname(args.out), { recursive: true });
  fs.writeFileSync(args.out, '');
  const startedAt = Date.now();
  const records = [];
  let requestId = null;
  let propRequestId = null;

  try {
    for (let index = 1; args.cycles > 0 ? index <= args.cycles : Date.now() - startedAt < args.durationMin * 60000; index += 1) {
      const useLegacy = Boolean(args.legacyAssetId && index % 2 === 0);
      const assetId = useLegacy ? args.legacyAssetId : args.assetId;
      const mode = args.onceEvery > 0 && index % args.onceEvery === 0 ? 'once' : 'loop';
      const base = `soak-${Date.now().toString(36)}-${index}`;
      requestId = base;
      // 模拟持续在场：usePetSleep 连续 10 分钟无 pointer 活动会入睡并取消演出。
      await wakePet(pet);
      const request = {
        requestId,
        command: { kind: 'motion', id: assetId, ...(mode === 'loop' ? { loop: true } : {}) },
      };
      // once 的 perform 在自然结束后才 resolve；不能 await 后再等待“播放中”。
      let receiptPromise = perform(main, request);
      let receipt = mode === 'loop' ? await receiptPromise : null;
      if (receipt?.status === 'rejected' && receipt.reason === 'sleeping') {
        await wakePet(pet);
        receiptPromise = perform(main, request);
        if (mode === 'loop') receipt = await receiptPromise;
      }
      if (receipt && !receipt.ok) throw new Error(`#${index} motion rejected: ${JSON.stringify(receipt)}`);
      await waitFor(async () => {
        const state = await snapshot(pet);
        return state.hasClip && state.motionId === assetId;
      }, `#${index} clip start ${assetId}`, 20_000);

      if (mode === 'once') {
        receipt = await receiptPromise;
        if (!receipt.ok) throw new Error(`#${index} once failed: ${JSON.stringify(receipt)}`);
        await waitFor(async () => !(await snapshot(pet)).hasClip, `#${index} once natural end`, 10_000);
      } else {
        await SLEEP(args.pauseMs);
        const cancelled = await cancel(main, requestId);
        if (!cancelled) throw new Error(`#${index} cancelDirective=false`);
        await waitFor(async () => !(await snapshot(pet)).hasClip, `#${index} clip stop`, 10_000);
      }

      const propCycle = args.propEvery > 0 && index % args.propEvery === 0;
      if (propCycle) {
        propRequestId = `${base}-prop`;
        const attached = await perform(main, {
          requestId: propRequestId,
          command: { kind: 'prop', prop: 'teacup', action: 'attach' },
        });
        if (!attached.ok) throw new Error(`#${index} attach rejected: ${JSON.stringify(attached)}`);
        await waitFor(async () => Boolean((await snapshot(pet)).props?.hold), `#${index} teacup hold`, 10_000);
      }

      const width = index % 2 === 0 ? 430 : 480;
      await pet.send('Emulation.setDeviceMetricsOverride', {
        width, height: 640, deviceScaleFactor: 1, mobile: false,
      });
      await SLEEP(350);

      if (propCycle) {
        const detached = await perform(main, {
          requestId: `${propRequestId}-off`,
          command: { kind: 'prop', prop: 'teacup', action: 'put-away' },
        });
        if (!detached.ok) throw new Error(`#${index} detach rejected: ${JSON.stringify(detached)}`);
      }
      const state = await assertClean(pet, `#${index} final`);
      const record = {
        at: new Date().toISOString(), cycle: index, mode, assetId, width, propCycle,
        clipKey: state.clipKey, phase: state.phase, scriptMotion: state.scriptMotion,
        seat: state.seat, frames: state.frames, resources: state.resources,
        heapMB: state.heapMB, domNodes: state.domNodes, errors: state.errors,
      };
      records.push(record);
      fs.appendFileSync(args.out, `${JSON.stringify(record)}\n`);
      console.log(`#${index} ${mode} ok · heap ${state.heapMB}MB · gpu ${JSON.stringify(state.resources)}`);
      requestId = null;
      propRequestId = null;
      await SLEEP(args.pauseMs);
    }

    const summary = summarize(records, startedAt);
    fs.appendFileSync(args.out, `${JSON.stringify({ summary })}\n`);
    console.log(JSON.stringify(summary, null, 2));
  } finally {
    if (requestId) await cancel(main, requestId).catch(() => false);
    if (propRequestId) {
      await perform(main, {
        requestId: `${propRequestId}-cleanup`,
        command: { kind: 'prop', prop: 'teacup', action: 'put-away' },
      }).catch(() => null);
    }
    await pet.send('Emulation.clearDeviceMetricsOverride').catch(() => {});
    main.close();
    pet.close();
  }
}

main().catch((error) => {
  console.error(`[pet-directive-soak] ${error.stack ?? error.message}`);
  process.exitCode = 1;
});
