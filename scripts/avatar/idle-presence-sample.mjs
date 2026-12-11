#!/usr/bin/env node
/**
 * v7.4 待机自然度只读采样：通过现有 __vrmDebugAll 采集标量，不改变动画写入。
 * node scripts/avatar/idle-presence-sample.mjs --cdp=http://127.0.0.1:43122 --role=pet --duration=30000
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { listWindowIdentities, findUniqueWindow } from '../cdp-window-identity.mjs';

export const SAMPLE_SCHEMA = '7.4-idle-presence-v1';

function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))];
}

function round(value, digits = 4) {
  return Number.isFinite(value) ? Number(value.toFixed(digits)) : null;
}

function dominantPeriod(samples, key) {
  const timed = samples
    .map((sample, index) => ({ at: sample.at ?? index * 100, value: sample.bones?.[key]?.[0] }))
    .filter((sample) => Number.isFinite(sample.at) && Number.isFinite(sample.value));
  if (timed.length < 20) return { periodSec: null, correlation: null };
  const durationSec = Math.max(0, timed.at(-1).at - timed[0].at) / 1000;
  if (durationSec < 8) return { periodSec: null, correlation: null };
  const sampleHz = (timed.length - 1) / durationSec;
  const values = timed.map((sample) => sample.value);
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const centered = values.map((value) => value - mean);
  const variance = centered.reduce((sum, value) => sum + value * value, 0);
  if (variance < 1e-8) return { periodSec: null, correlation: null };
  let best = { lag: 0, score: -2 };
  for (let lag = Math.round(sampleHz * 3.2); lag <= Math.round(sampleHz * 5.4); lag += 1) {
    let score = 0;
    let norm = 0;
    for (let i = 0; i + lag < centered.length; i += 1) {
      score += centered[i] * centered[i + lag];
      norm += centered[i] * centered[i];
    }
    score = norm > 0 ? score / norm : 0;
    if (score > best.score) best = { lag, score };
  }
  return { periodSec: best.lag && best.score >= 0.5 ? round(best.lag / sampleHz, 2) : null,
    correlation: round(best.score, 3) };
}

export function sanitizeSamplerText(value) {
  return String(value ?? '')
    .replace(/([?&])[^#\s"'<>]*/g, '$1[QUERY_REDACTED]')
    .replace(/\b(?:[A-Z]:\\|\/(?:home|Users|tmp|private\/tmp)\/)[^\s"'<>]+/gi, '[LOCAL_PATH]')
    .slice(0, 160);
}

export function summarizeIdlePresence(payload) {
  const samples = payload.samples ?? [];
  const intervals = (payload.frameDts ?? []).slice(1).map((dt) => dt * 1000);
  const events = payload.events ?? [];
  const gestures = events.filter((event) => event.type === 'gesture');
  const blinks = events.filter((event) => event.type === 'blink');
  const starts = events.filter((event) => event.type === 'speech-start');
  const ends = events.filter((event) => event.type === 'speech-end');
  let speechMs = 0;
  for (const start of starts) {
    const end = ends.find((event) => event.seq > start.seq);
    if (end) speechMs += Math.max(0, end.at - start.at);
  }
  const motion = {};
  for (const bone of ['head', 'spine', 'chest', 'leftEye', 'rightEye']) {
    const values = samples.map((sample) => sample.bones?.[bone]?.[0]).filter(Number.isFinite);
    const deltas = values.slice(1).map((value, index) => Math.abs(value - values[index]));
    motion[bone] = {
      samples: values.length,
      rangeRad: values.length ? round(Math.max(...values) - Math.min(...values)) : null,
      meanStepRad: deltas.length ? round(deltas.reduce((a, b) => a + b, 0) / deltas.length, 5) : null,
      ...dominantPeriod(samples, bone),
    };
  }
  const axisRange = (values) => values.length ? round(Math.max(...values) - Math.min(...values), 5) : null;
  const gaze = {};
  for (const [axis, index] of [['x', 0], ['y', 1], ['z', 2]]) {
    gaze[axis + 'Range'] = axisRange(samples.map((s) => s.gazeTarget?.[index]).filter(Number.isFinite));
  }
  const rootYs = samples.map((s) => s.rootY).filter(Number.isFinite);
  const morph = {};
  for (const name of ['blink', 'winkLeft', 'winkRight', 'aa']) {
    const values = samples.map((s) => s.morphs?.[name]).filter(Number.isFinite);
    morph[name] = { samples: values.length, max: values.length ? round(Math.max(...values), 3) : null };
  }
  const eventTimeline = events.map((event) => ({
    seq: event.seq ?? null, at: event.at ?? null, type: event.type ?? null,
    ...(event.kind ? { kind: String(event.kind).slice(0, 32) } : {}),
  }));
  return {
    schema: SAMPLE_SCHEMA, label: payload.label ?? null, role: payload.role ?? null,
    phase: payload.phase ?? null, durationMs: payload.durationMs ?? null,
    capability: payload.capability ?? null, viewport: payload.viewport ?? null,
    buildId: payload.buildId ?? null,
    timing: {
      frames: intervals.length,
      p50FrameMs: round(percentile(intervals, 0.5), 2),
      p95FrameMs: round(percentile(intervals, 0.95), 2),
      maxFrameMs: round(Math.max(0, ...intervals), 2),
    },
    motion,
    gaze,
    rootY: { samples: rootYs.length, min: rootYs.length ? round(Math.min(...rootYs), 7) : null,
      max: rootYs.length ? round(Math.max(...rootYs), 7) : null },
    morph,
    events: {
      gestureCount: gestures.length,
      gestureKinds: [...new Set(gestures.map((event) => event.kind).filter(Boolean))],
      blinkCount: blinks.length,
      blinkIntervalsMs: blinks.slice(1).map((event, index) => Math.round(event.at - blinks[index].at)),
      speechStartCount: starts.length, speechEndCount: ends.length, speechMs: Math.round(speechMs),
    },
    eventTimeline,
    restored: payload.restored ?? null,
    pageErrors: (payload.pageErrors ?? []).map(sanitizeSamplerText),
  };
}

function parseArgs(argv) {
  const options = { cdp: 'http://127.0.0.1:43122', role: 'pet', meeting: null, actor: 0,
    duration: 30_000, phase: 'idle', out: null };
  for (let i = 0; i < argv.length; i += 1) {
    const [key, inline] = argv[i].split('=', 2);
    const value = () => inline ?? argv[++i];
    if (key === '--cdp') options.cdp = value();
    else if (key === '--role') options.role = value();
    else if (key === '--meeting') options.meeting = value();
    else if (key === '--actor') options.actor = Number(value());
    else if (key === '--duration') options.duration = Number(value());
    else if (key === '--phase') options.phase = value();
    else if (key === '--out') options.out = value();
    else throw new Error(`未知参数：${key}`);
  }
  if (!Number.isFinite(options.duration) || options.duration < 1000) throw new Error('--duration >= 1000');
  if (!Number.isInteger(options.actor) || options.actor < 0) throw new Error('--actor 必须是非负整数');
  if (!['idle', 'listening', 'speech', 'custom'].includes(options.phase)) throw new Error('非法 --phase');
  return options;
}

// 该函数会被 Playwright 序列化后在页面执行，不能引用 Node 作用域变量。
export function installIdlePresenceSampler({ actor, label, role }) {
  const probes = window.__vrmDebugAll ?? [];
  const probe = probes[actor];
  if (!probe) throw new Error(`缺少 __vrmDebugAll[${actor}]，实际 ${probes.length} 个`);
  const startAt = performance.now();
  const state = { samples: [], frameDts: [], events: [], seq: 0, stopped: false,
    restoreFns: [], raf: 0, lastFrame: 0, lastSpeech: false };
  const buildId = /^[\w:.-]{1,128}$/.test(window.__NEXT_DATA__?.buildId ?? '')
    ? window.__NEXT_DATA__.buildId : null;
  let modelHash = 2166136261;
  for (const char of String(probe.vrm.scene.uuid)) modelHash = Math.imul(modelHash ^ char.charCodeAt(0), 16777619);
  const capability = { lookAt: Boolean(probe.vrm.lookAt),
    eyeBones: ['leftEye', 'rightEye'].filter((name) => probe.vrm.humanoid?.getNormalizedBoneNode?.(name)).length,
    modelHash: (modelHash >>> 0).toString(16).slice(0, 8), actors: probes.length, actor };
  const boneNames = ['head', 'spine', 'chest', 'leftEye', 'rightEye'];
  const readBone = (name) => {
    const node = probe.vrm.humanoid?.getNormalizedBoneNode?.(name);
    if (!node) return null;
    return [node.quaternion.x, node.quaternion.y, node.quaternion.z, node.quaternion.w];
  };
  const first = Object.fromEntries(boneNames.map((name) => [name, readBone(name)]));
  const relativeAngles = (q, base) => {
    if (!q || !base) return null;
    const dot = Math.min(1, Math.abs(q[0] * base[0] + q[1] * base[1] + q[2] * base[2] + q[3] * base[3]));
    const inv = [-base[0], -base[1], -base[2], base[3]];
    const multiply = (a, b) => [
      a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
      a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
      a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
      a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
    ];
    const rel = multiply(q, inv);
    return [2 * Math.acos(dot), rel[0], rel[1], rel[2]];
  };
  const emit = (type, detail = {}) => {
    if (state.stopped) return;
    state.events.push({ seq: ++state.seq, at: Math.round(performance.now() - startAt), type, ...detail });
  };
  const patch = (object, key, wrapper) => {
    if (!object || typeof object[key] !== 'function') return;
    const descriptor = Object.getOwnPropertyDescriptor(object, key);
    const original = object[key];
    object[key] = function patched(...args) { return wrapper(original, args, this); };
    state.restoreFns.push(() => {
      if (descriptor) Object.defineProperty(object, key, descriptor);
      else delete object[key];
    });
  };
  patch(probe.controller, 'update', (original, args, receiver) => {
    const now = performance.now();
    if (state.lastFrame) state.frameDts.push(Math.min(1, (now - state.lastFrame) / 1000));
    state.lastFrame = now;
    return original.apply(receiver, args);
  });
  patch(probe.controller.face, 'applyLipSync', (original, args, receiver) => {
    const speaking = Boolean(args[0]);
    if (speaking !== state.lastSpeech) {
      emit(speaking ? 'speech-start' : 'speech-end');
      state.lastSpeech = speaking;
    }
    return original.apply(receiver, args);
  });
  patch(probe.controller.pose, 'playGesture', (original, args, receiver) => {
    emit('gesture', { kind: String(args[0] ?? 'unknown').slice(0, 32) });
    return original.apply(receiver, args);
  });
  patch(probe.controller.face, 'triggerBlink', (original, args, receiver) => {
    emit('blink');
    return original.apply(receiver, args);
  });
  const readMorphs = () => {
    const em = probe.vrm.expressionManager;
    if (!em) return null;
    const out = {};
    for (const name of ['blink', 'winkLeft', 'winkRight', 'aa']) {
      try { out[name] = Math.round((em.getValue?.(name) ?? 0) * 1000) / 1000; }
      catch { out[name] = null; }
    }
    return out;
  };
  let lastSample = 0;
  const tick = () => {
    if (state.stopped) return;
    const at = performance.now();
    if (at - lastSample >= 90) {
      lastSample = at;
      const bones = {};
      for (const name of boneNames) bones[name] = relativeAngles(readBone(name), first[name]);
      const gaze = probe.controller.pose?.gazeTarget;
      state.samples.push({ at: Math.round(at - startAt), bones, morphs: readMorphs(),
        gazeTarget: gaze ? [gaze.position.x, gaze.position.y, gaze.position.z].map((v) => Math.round(v * 10000) / 10000) : null,
        rootY: Math.round(probe.vrm.scene.position.y * 1e7) / 1e7 });
    }
    state.raf = requestAnimationFrame(tick);
  };
  state.raf = requestAnimationFrame(tick);
  const api = {
    export() {
      if (state.result) return state.result;
      state.stopped = true;
      cancelAnimationFrame(state.raf);
      for (const restore of state.restoreFns.reverse()) restore();
      state.result = { schema: '7.4-idle-presence-v1', label, role, buildId, capability,
        viewport: [innerWidth, innerHeight], durationMs: Math.round(performance.now() - startAt),
        samples: state.samples, events: state.events, frameDts: state.frameDts, restored: true };
      return state.result;
    },
  };
  window.__idlePresenceSampler = api;
  return { installed: true, capability };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const { chromium } = await import('playwright');
  const browser = await chromium.connectOverCDP(options.cdp);
  const pageErrors = [];
  let page;
  try {
    const windows = await listWindowIdentities(browser);
    let target;
    if (options.role === 'main' || options.role === 'stage') {
      target = findUniqueWindow(windows, options.role);
      if (options.role === 'stage' && options.meeting && !target.url.includes(`meeting=${options.meeting}`)) {
        throw new Error('唯一 stage 的 meeting 参数不匹配；禁止换用其他 target');
      }
    } else {
      const matches = windows.filter((win) => win.role === options.role);
      if (matches.length !== 1) throw new Error(`${options.role} 窗口数量必须为 1，实际 ${matches.length}`);
      target = matches[0];
    }
    page = target.page;
    page.on('pageerror', (error) => {
      if (pageErrors.length < 5) pageErrors.push(sanitizeSamplerText(error.message));
    });
    await page.evaluate(() => window.__idlePresenceSampler?.export?.());
    const installed = await page.evaluate(installIdlePresenceSampler,
      { actor: options.actor, label: options.phase, role: target.role });
    await page.waitForTimeout(options.duration);
    const payload = await page.evaluate(() => {
      const result = window.__idlePresenceSampler.export();
      window.__idlePresenceSampler = null;
      return result;
    });
    const summary = summarizeIdlePresence({ ...payload, pageErrors });
    const out = options.out ?? path.join(process.env.TEMP ?? process.cwd(), `wbfm-idle-${Date.now()}.json`);
    await mkdir(path.dirname(path.resolve(out)), { recursive: true });
    await writeFile(path.resolve(out), `${JSON.stringify({ ...summary, phase: options.phase }, null, 2)}\n`, 'utf8');
    console.log(JSON.stringify({ out: path.resolve(out), installed, ...summary }, null, 2));
  } finally {
    await page?.evaluate(() => window.__idlePresenceSampler?.export?.()).catch(() => {});
    await browser.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`[idle-presence] ${String(error?.message ?? error).slice(0, 240)}`);
    process.exitCode = 1;
  });
}
