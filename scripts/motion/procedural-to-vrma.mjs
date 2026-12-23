#!/usr/bin/env node
/**
 * 离线动作管线：结构化原创关键帧 → VRMA（VRMC_vrm_animation）。
 *
 * 输入是原创动作 JSON（归一化 humanoid 空间，T-pose 为单位元，欧拉角单位为度、XYZ 序），
 * 输出标准 VRMA GLB，供 three-vrm / @pixiv/three-vrm-animation 在 VRM0/VRM1 上重定向播放。
 * 本脚本不读取任何第三方 VRMA，也不在运行时引入依赖。
 *
 * 用法：
 *   node scripts/motion/procedural-to-vrma.mjs <motion.json|目录> <out.vrma|输出目录>
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { toGlb } from './bvh-to-vrma.mjs';

/** 规范 humanoid 静息骨架：名称 → [父骨, 相对父骨的静息平移（米）]；T-pose 静息旋转均为单位元。 */
export const HUMANOID_REST = Object.freeze({
  hips: [null, [0, 0.94, 0]],
  spine: ['hips', [0, 0.1, 0]],
  chest: ['spine', [0, 0.12, 0]],
  upperChest: ['chest', [0, 0.1, 0]],
  neck: ['upperChest', [0, 0.12, 0]],
  head: ['neck', [0, 0.1, 0]],
  leftShoulder: ['upperChest', [0.05, 0.06, 0]],
  leftUpperArm: ['leftShoulder', [0.08, 0.02, 0]],
  leftLowerArm: ['leftUpperArm', [0.26, 0, 0]],
  leftHand: ['leftLowerArm', [0.24, 0, 0]],
  rightShoulder: ['upperChest', [-0.05, 0.06, 0]],
  rightUpperArm: ['rightShoulder', [-0.08, 0.02, 0]],
  rightLowerArm: ['rightUpperArm', [-0.26, 0, 0]],
  rightHand: ['rightLowerArm', [-0.24, 0, 0]],
  leftUpperLeg: ['hips', [0.09, -0.04, 0]],
  leftLowerLeg: ['leftUpperLeg', [0, -0.42, 0]],
  leftFoot: ['leftLowerLeg', [0, -0.42, 0]],
  leftToes: ['leftFoot', [0, -0.06, 0.1]],
  rightUpperLeg: ['hips', [-0.09, -0.04, 0]],
  rightLowerLeg: ['rightUpperLeg', [0, -0.42, 0]],
  rightFoot: ['rightLowerLeg', [0, -0.42, 0]],
  rightToes: ['rightFoot', [0, -0.06, 0.1]],
});

export const EASING_NAMES = ['linear', 'easeIn', 'easeOut', 'easeInOut'];
export const EXPECTATION_OPS = ['>=', '>', '<=', '<'];

const EASINGS = {
  linear: (t) => t,
  easeIn: (t) => t * t * t,
  easeOut: (t) => 1 - (1 - t) ** 3,
  easeInOut: (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2),
};

const DEG = Math.PI / 180;

function fail(message) {
  throw new Error(message);
}

/** 欧拉角（度，XYZ 序，与 three 一致）→ 四元数 [x,y,z,w]。 */
export function quatFromEulerDeg([xDeg = 0, yDeg = 0, zDeg = 0]) {
  const x = xDeg * DEG;
  const y = yDeg * DEG;
  const z = zDeg * DEG;
  const c1 = Math.cos(x / 2);
  const c2 = Math.cos(y / 2);
  const c3 = Math.cos(z / 2);
  const s1 = Math.sin(x / 2);
  const s2 = Math.sin(y / 2);
  const s3 = Math.sin(z / 2);
  return [
    s1 * c2 * c3 + c1 * s2 * s3,
    c1 * s2 * c3 - s1 * c2 * s3,
    c1 * c2 * s3 + s1 * s2 * c3,
    c1 * c2 * c3 - s1 * s2 * s3,
  ];
}

function normalizeQuat(q) {
  const len = Math.hypot(q[0], q[1], q[2], q[3]);
  if (!(len > 1e-8)) fail('四元数长度为 0');
  return q.map((v) => v / len);
}

/** 球面插值（最短弧）；输入需已归一化。 */
export function slerpQuat(a, b, t) {
  let dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  let target = b;
  if (dot < 0) {
    dot = -dot;
    target = [-b[0], -b[1], -b[2], -b[3]];
  }
  if (dot > 0.9995) {
    return normalizeQuat([
      a[0] + (target[0] - a[0]) * t,
      a[1] + (target[1] - a[1]) * t,
      a[2] + (target[2] - a[2]) * t,
      a[3] + (target[3] - a[3]) * t,
    ]);
  }
  const theta = Math.acos(Math.min(1, Math.max(-1, dot)));
  const sinTheta = Math.sin(theta);
  const wa = Math.sin((1 - t) * theta) / sinTheta;
  const wb = Math.sin(t * theta) / sinTheta;
  return normalizeQuat([
    a[0] * wa + target[0] * wb,
    a[1] * wa + target[1] * wb,
    a[2] * wa + target[2] * wb,
    a[3] * wa + target[3] * wb,
  ]);
}

function validateRotation(value, where) {
  if (!Array.isArray(value) || value.length !== 3 || value.some((v) => !Number.isFinite(v))) {
    fail(`${where}: rotation 必须是 3 个有限数字（度）`);
  }
  return value;
}

function validateTrack(bone, rawKeys, durationMs, loop) {
  if (!HUMANOID_REST[bone]) fail(`未知 humanoid 骨骼：${bone}`);
  if (!Array.isArray(rawKeys) || rawKeys.length === 0) fail(`${bone}: 至少需要 1 个关键帧`);
  const keys = rawKeys.map((raw, index) => {
    if (!raw || typeof raw !== 'object') fail(`${bone}[${index}]: 关键帧必须是对象`);
    if (!Number.isFinite(raw.at) || raw.at < 0 || raw.at > durationMs) {
      fail(`${bone}[${index}]: at 必须在 0..${durationMs}ms 内`);
    }
    const easing = raw.easing ?? 'easeInOut';
    if (!EASING_NAMES.includes(easing)) fail(`${bone}[${index}]: 未知 easing ${easing}`);
    return { at: raw.at, quat: normalizeQuat(quatFromEulerDeg(validateRotation(raw.rotation, `${bone}[${index}]`))), easing };
  }).sort((a, b) => a.at - b.at);
  for (let i = 1; i < keys.length; i += 1) {
    if (keys[i].at <= keys[i - 1].at) fail(`${bone}: 关键帧 at 不能重复`);
  }
  if (keys.length > 1) {
    if (keys[0].at !== 0) fail(`${bone}: 多关键帧轨道必须从 0ms 开始`);
    if (keys[keys.length - 1].at !== durationMs) fail(`${bone}: 多关键帧轨道必须结束于 ${durationMs}ms`);
  }
  if (loop && keys.length > 1) {
    const a = keys[0].quat;
    const b = keys[keys.length - 1].quat;
    const dot = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);
    if (dot < 0.9999) fail(`${bone}: loop 动作首尾姿态必须一致`);
  }
  return keys;
}

/** 校验可观察验收点（expectations）；未知指标不在此拒绝，由分析器标记为需校准。 */
function validateExpectations(raw) {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) fail('expectations 必须是数组');
  return raw.map((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) fail(`expectations[${index}]: 必须是对象`);
    if (typeof item.metric !== 'string' || !item.metric.trim()) fail(`expectations[${index}]: 缺少 metric`);
    if (!EXPECTATION_OPS.includes(item.op)) fail(`expectations[${index}]: op 必须是 ${EXPECTATION_OPS.join(' | ')}`);
    if (!Number.isFinite(item.value)) fail(`expectations[${index}]: value 必须是有限数字`);
    if (item.side !== undefined && typeof item.side !== 'string') fail(`expectations[${index}]: side 必须是字符串`);
    return {
      metric: item.metric.trim(),
      op: item.op,
      value: item.value,
      ...(item.side !== undefined ? { side: item.side } : {}),
    };
  });
}

/** 校验并归一化动作定义；返回可直接烘焙的模型。 */
export function validateMotion(raw) {
  if (!raw || typeof raw !== 'object') fail('动作定义必须是对象');
  for (const field of ['id', 'origin', 'license', 'author']) {
    if (typeof raw[field] !== 'string' || !raw[field].trim()) fail(`缺少必填元数据：${field}`);
  }
  if (!Number.isFinite(raw.durationMs) || raw.durationMs <= 0) fail('durationMs 必须为正数');
  const fps = raw.fps ?? 30;
  if (!Number.isFinite(fps) || fps <= 0 || fps > 120) fail('fps 必须在 (0, 120] 内');
  if (!raw.tracks || typeof raw.tracks !== 'object' || Array.isArray(raw.tracks)) fail('tracks 必须是对象');
  const bones = Object.keys(raw.tracks);
  if (bones.length === 0) fail('tracks 至少需要一条骨骼轨道');
  const loop = raw.loop === true;
  const expectations = validateExpectations(raw.expectations);
  const tracks = bones.map((bone) => ({
    bone,
    keys: validateTrack(bone, raw.tracks[bone], raw.durationMs, loop),
  }));
  return {
    id: raw.id.trim(),
    title: typeof raw.title === 'string' ? raw.title : raw.id.trim(),
    origin: raw.origin.trim(),
    license: raw.license.trim(),
    author: raw.author.trim(),
    description: typeof raw.description === 'string' ? raw.description : '',
    loop,
    durationMs: raw.durationMs,
    fps,
    expectations,
    tracks,
  };
}

/** 在给定时间采样一条轨道的四元数。 */
export function sampleTrack(keys, timeMs) {
  if (keys.length === 1) return keys[0].quat;
  if (timeMs <= keys[0].at) return keys[0].quat;
  const last = keys[keys.length - 1];
  if (timeMs >= last.at) return last.quat;
  let index = 0;
  while (index < keys.length - 1 && timeMs >= keys[index + 1].at) index += 1;
  const from = keys[index];
  const to = keys[index + 1];
  const span = to.at - from.at;
  const raw = span > 0 ? (timeMs - from.at) / span : 0;
  const eased = EASINGS[to.easing](Math.min(1, Math.max(0, raw)));
  return slerpQuat(from.quat, to.quat, eased);
}

/** 生成 VRMA 的 glTF JSON + BIN。 */
export function buildVrmaFromMotion(raw) {
  const motion = validateMotion(raw);
  const frameCount = Math.max(1, Math.round((motion.durationMs / 1000) * motion.fps));
  const times = Array.from({ length: frameCount + 1 }, (_, i) => i / motion.fps);
  const duration = frameCount / motion.fps;

  const boneNames = Object.keys(HUMANOID_REST);
  const indexOf = new Map(boneNames.map((name, i) => [name, i]));
  const nodes = boneNames.map((name) => ({
    name,
    translation: [...HUMANOID_REST[name][1]],
    children: [],
  }));
  for (const name of boneNames) {
    const parent = HUMANOID_REST[name][0];
    if (parent) nodes[indexOf.get(parent)].children.push(indexOf.get(name));
  }
  for (const node of nodes) if (node.children.length === 0) delete node.children;

  const channels = [];
  const samplers = [];
  const accessors = [];
  const bufferViews = [];
  const chunks = [];
  let binOffset = 0;

  function pushAccessor(values, type, componentsPerElement, minMax = false) {
    const byteLength = values.length * 4;
    const bufferViewIndex = bufferViews.length;
    bufferViews.push({ buffer: 0, byteOffset: binOffset, byteLength });
    chunks.push(Buffer.from(new Float32Array(values).buffer));
    binOffset += byteLength;
    const accessor = {
      bufferView: bufferViewIndex,
      componentType: 5126,
      count: values.length / componentsPerElement,
      type,
    };
    if (minMax) {
      accessor.min = [Math.min(...values)];
      accessor.max = [Math.max(...values)];
    }
    accessors.push(accessor);
    return accessors.length - 1;
  }

  const inputAccessor = pushAccessor(times, 'SCALAR', 1, true);
  for (const { bone, keys } of motion.tracks) {
    const values = [];
    for (const time of times) values.push(...sampleTrack(keys, time * 1000));
    const outputAccessor = pushAccessor(values, 'VEC4', 4);
    samplers.push({ input: inputAccessor, output: outputAccessor, interpolation: 'LINEAR' });
    channels.push({ sampler: samplers.length - 1, target: { node: indexOf.get(bone), path: 'rotation' } });
  }

  const humanBones = {};
  for (const name of boneNames) humanBones[name] = { node: indexOf.get(name) };
  const rootIndex = indexOf.get('hips');
  const json = {
    asset: {
      version: '2.0',
      generator: 'wbfm-procedural-to-vrma',
      extras: {
        id: motion.id,
        title: motion.title,
        origin: motion.origin,
        license: motion.license,
        author: motion.author,
        description: motion.description,
        loop: motion.loop,
        sourceDurationMs: motion.durationMs,
        sourceFps: motion.fps,
        ...(motion.expectations.length > 0 ? { expectations: motion.expectations } : {}),
      },
    },
    extensionsUsed: ['VRMC_vrm_animation'],
    extensions: {
      VRMC_vrm_animation: {
        specVersion: '1.0',
        humanoid: { humanBones },
      },
    },
    scene: 0,
    scenes: [{ nodes: [rootIndex] }],
    nodes,
    animations: [{ name: motion.id, channels, samplers }],
    accessors,
    bufferViews,
    buffers: [{ byteLength: binOffset }],
  };
  return {
    json,
    bin: Buffer.concat(chunks),
    stats: {
      id: motion.id,
      bones: boneNames.length,
      tracks: motion.tracks.length,
      frames: frameCount,
      duration,
      fps: motion.fps,
      loop: motion.loop,
    },
  };
}

function processOne(input, output) {
  const motion = JSON.parse(fs.readFileSync(input, 'utf8'));
  const { json, bin, stats } = buildVrmaFromMotion(motion);
  const glb = toGlb(json, bin);
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, glb);
  console.log(
    `[motion] ${path.relative(process.cwd(), input)} → ${path.relative(process.cwd(), output)} | ` +
      `${stats.tracks} 轨道 / ${stats.frames + 1} 帧 / ${stats.duration.toFixed(3)}s @${stats.fps}fps / ${glb.length} bytes`,
  );
  return { output, stats, bytes: glb.length };
}

function main() {
  const args = process.argv.slice(2);
  if (args.length < 2 || args.includes('--help')) {
    console.log('用法: node scripts/motion/procedural-to-vrma.mjs <motion.json|目录> <out.vrma|输出目录>');
    process.exit(args.length < 2 ? 1 : 0);
  }
  const input = path.resolve(args[0]);
  const output = path.resolve(args[1]);
  const inputStat = fs.statSync(input);
  if (inputStat.isDirectory()) {
    const files = fs.readdirSync(input).filter((name) => name.endsWith('.json')).sort();
    if (files.length === 0) fail(`目录内没有 .json 动作：${input}`);
    for (const file of files) {
      const motion = JSON.parse(fs.readFileSync(path.join(input, file), 'utf8'));
      const name = typeof motion.id === 'string' && motion.id.trim() ? motion.id.trim() : path.basename(file, '.json');
      processOne(path.join(input, file), path.join(output, `${name}.vrma`));
    }
    return;
  }
  const motion = JSON.parse(fs.readFileSync(input, 'utf8'));
  const name = typeof motion.id === 'string' && motion.id.trim() ? motion.id.trim() : path.basename(input, '.json');
  const target = fs.existsSync(output) && fs.statSync(output).isDirectory()
    ? path.join(output, `${name}.vrma`)
    : output;
  processOne(input, target);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
