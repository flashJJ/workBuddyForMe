#!/usr/bin/env node
/**
 * VRMA 静态检查器（离线，零第三方依赖）。
 *
 * 校验 GLB 容器、VRMC_vrm_animation 扩展、humanoid 骨骼映射、轨道/采样器/时间轴、
 * 四元数归一化与 provenance（asset.extras），输出可机读 JSON 或文本摘要。
 * 不替代真机动态评审（帧审计/回 idle/持物共存等）。
 *
 * 用法：
 *   node scripts/motion/inspect-vrma.mjs <file.vrma|目录> [--json]
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;
const REQUIRED_BONES = ['hips', 'spine', 'head', 'leftUpperArm', 'rightUpperArm', 'leftUpperLeg', 'rightUpperLeg'];
const COMPONENTS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

function fail(message) {
  throw new Error(message);
}

/** 解析 GLB 容器；返回 JSON 与 BIN chunk。 */
export function parseGlb(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 20) fail('不是有效 GLB：文件过短');
  if (buffer.readUInt32LE(0) !== GLB_MAGIC) fail('不是有效 GLB：magic 不匹配');
  if (buffer.readUInt32LE(4) !== 2) fail(`不支持的 GLB 版本：${buffer.readUInt32LE(4)}`);
  const totalLength = buffer.readUInt32LE(8);
  if (totalLength !== buffer.length) fail(`GLB 长度不一致：头部 ${totalLength} / 实际 ${buffer.length}`);
  let offset = 12;
  let json = null;
  let bin = null;
  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32LE(offset);
    const type = buffer.readUInt32LE(offset + 4);
    const start = offset + 8;
    const end = start + length;
    if (end > buffer.length) fail('GLB chunk 越界');
    if (type === CHUNK_JSON) json = JSON.parse(buffer.toString('utf8', start, end));
    else if (type === CHUNK_BIN) bin = buffer.subarray(start, end);
    offset = end;
  }
  if (!json) fail('GLB 缺少 JSON chunk');
  return { json, bin: bin ?? Buffer.alloc(0) };
}

function readAccessor(json, bin, index, where) {
  const accessor = json.accessors?.[index];
  if (!accessor) fail(`${where}: accessor ${index} 不存在`);
  if (accessor.componentType !== 5126) fail(`${where}: 仅支持 FLOAT(5126) accessor`);
  const components = COMPONENTS[accessor.type];
  if (!components) fail(`${where}: 不支持的 accessor 类型 ${accessor.type}`);
  if (!Number.isInteger(accessor.count) || accessor.count < 0) fail(`${where}: accessor.count 非法`);
  const view = json.bufferViews?.[accessor.bufferView];
  if (!view) fail(`${where}: bufferView ${accessor.bufferView} 不存在`);
  if (view.buffer !== 0) fail(`${where}: 仅支持内嵌 buffer 0`);
  const stride = view.byteStride || components * 4;
  const base = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  if (base + (accessor.count - 1) * stride + components * 4 > bin.length) fail(`${where}: accessor 越界`);
  const rows = [];
  for (let i = 0; i < accessor.count; i += 1) {
    const row = [];
    for (let c = 0; c < components; c += 1) row.push(bin.readFloatLE(base + i * stride + c * 4));
    rows.push(row);
  }
  return rows;
}

function restHipsY(json, bones) {
  const hipsNode = bones?.hips?.node;
  if (!Number.isInteger(hipsNode) || !json.nodes?.[hipsNode]) return null;
  const parent = new Map();
  json.nodes.forEach((node, index) => {
    for (const child of node.children ?? []) parent.set(child, index);
  });
  let y = 0;
  let current = hipsNode;
  const guard = new Set();
  while (Number.isInteger(current) && !guard.has(current)) {
    guard.add(current);
    y += json.nodes[current]?.translation?.[1] ?? 0;
    current = parent.get(current);
  }
  return y;
}

function inspectAnimation(json, bin, animation, index, errors, extension) {
  const where = `animations[${index}]`;
  const channels = Array.isArray(animation.channels) ? animation.channels : [];
  const samplers = Array.isArray(animation.samplers) ? animation.samplers : [];
  if (channels.length === 0) errors.push(`${where}: 没有任何动画轨道`);
  const seen = new Set();
  const bones = new Set();
  let frames = 0;
  let duration = 0;
  let fps = 0;
  const sampleDeltas = [];
  const hipsNode = extension?.humanoid?.humanBones?.hips?.node;
  const expressionNodes = new Set(
    Object.values(extension?.expressions?.preset ?? {})
      .map((expression) => expression?.node)
      .filter((node) => Number.isInteger(node)),
  );
  channels.forEach((channel, channelIndex) => {
    const cw = `${where}.channels[${channelIndex}]`;
    const nodeIndex = channel.target?.node;
    const targetPath = channel.target?.path;
    if (!Number.isInteger(nodeIndex) || !json.nodes?.[nodeIndex]) {
      errors.push(`${cw}: target.node 非法`);
      return;
    }
    if (targetPath !== 'rotation' && targetPath !== 'translation') {
      errors.push(`${cw}: 不支持的 target.path ${targetPath}`);
      return;
    }
    if (targetPath === 'translation' && nodeIndex !== hipsNode && !expressionNodes.has(nodeIndex)) {
      errors.push(`${cw}: 仅 hips 允许 translation 轨道（表达式节点除外；当前 ${json.nodes[nodeIndex].name}）`);
      return;
    }
    const key = `${nodeIndex}:${targetPath}`;
    if (seen.has(key)) errors.push(`${cw}: 同一节点/路径存在重复轨道`);
    seen.add(key);
    const sampler = samplers[channel.sampler];
    if (!sampler) {
      errors.push(`${cw}: sampler ${channel.sampler} 不存在`);
      return;
    }
    if (sampler.interpolation && !['LINEAR', 'STEP'].includes(sampler.interpolation)) {
      errors.push(`${cw}: 不支持的插值 ${sampler.interpolation}`);
    }
    try {
      const times = readAccessor(json, bin, sampler.input, `${cw}.input`).map((row) => row[0]);
      const outputs = readAccessor(json, bin, sampler.output, `${cw}.output`);
      if (times.length < 2) errors.push(`${cw}: 输入时间帧数不足 2`);
      if (outputs.length !== times.length) errors.push(`${cw}: 输入/输出帧数不一致`);
      if (times.some((t) => !Number.isFinite(t))) errors.push(`${cw}: 时间含 NaN/Infinity`);
      if (Math.abs(times[0] ?? 0) > 1e-6) errors.push(`${cw}: 时间轴必须从 0 开始`);
      for (let i = 1; i < times.length; i += 1) {
        const delta = times[i] - times[i - 1];
        if (!(delta > 0)) errors.push(`${cw}: 时间轴必须严格递增`);
        else sampleDeltas.push(delta);
      }
      const components = targetPath === 'rotation' ? 4 : 3;
      outputs.forEach((row, rowIndex) => {
        if (row.some((v) => !Number.isFinite(v))) errors.push(`${cw}: 第 ${rowIndex} 帧含 NaN/Infinity`);
        if (targetPath === 'rotation') {
          const norm = Math.hypot(...row);
          if (Math.abs(norm - 1) > 1e-3) errors.push(`${cw}: 第 ${rowIndex} 帧四元数未归一化（norm=${norm.toFixed(4)}）`);
        }
        if (row.length !== components) errors.push(`${cw}: 分量数应为 ${components}`);
      });
      frames = Math.max(frames, times.length);
      duration = Math.max(duration, times[times.length - 1] ?? 0);
      const boneName = json.extensions.VRMC_vrm_animation.humanoid.humanBones;
      for (const [name, bone] of Object.entries(boneName)) {
        if (bone?.node === nodeIndex) bones.add(name);
      }
    } catch (error) {
      errors.push(`${cw}: ${error.message}`);
    }
  });
  if (sampleDeltas.length > 0) {
    const sorted = [...sampleDeltas].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    fps = median > 0 ? Number((1 / median).toFixed(2)) : 0;
  }
  return {
    name: typeof animation.name === 'string' ? animation.name : `animation-${index}`,
    channels: channels.length,
    frames,
    duration: Number(duration.toFixed(4)),
    fps,
    bones: [...bones].sort(),
  };
}

/** 检查一个 VRMA Buffer；返回结构化报告。 */
export function inspectVrmaBuffer(buffer, options = {}) {
  const errors = [];
  const warnings = [];
  const report = {
    ok: false,
    file: options.file ?? null,
    bytes: buffer.length,
    sha256: crypto.createHash('sha256').update(buffer).digest('hex'),
    generator: null,
    specVersion: null,
    extras: null,
    humanoidBones: 0,
    restHipsY: null,
    tracks: { channels: 0, rotations: 0, translations: 0 },
    animations: [],
    warnings,
    errors,
  };
  let json;
  let bin;
  try {
    ({ json, bin } = parseGlb(buffer));
  } catch (error) {
    errors.push(error.message);
    return report;
  }
  report.generator = json.asset?.generator ?? null;
  report.extras = json.asset?.extras ?? null;
  if (!Array.isArray(json.extensionsUsed) || !json.extensionsUsed.includes('VRMC_vrm_animation')) {
    errors.push('extensionsUsed 缺少 VRMC_vrm_animation');
  }
  const extension = json.extensions?.VRMC_vrm_animation;
  if (!extension) errors.push('extensions 缺少 VRMC_vrm_animation');
  else {
    report.specVersion = extension.specVersion ?? null;
    if (extension.specVersion !== '1.0') errors.push(`不支持的 specVersion：${extension.specVersion}`);
    const bones = extension.humanoid?.humanBones;
    if (!bones || typeof bones !== 'object' || Object.keys(bones).length === 0) {
      errors.push('humanoid.humanBones 为空');
    } else {
      report.humanoidBones = Object.keys(bones).length;
      for (const required of REQUIRED_BONES) {
        if (!bones[required]) errors.push(`humanoid 缺少核心骨骼：${required}`);
      }
      for (const [name, bone] of Object.entries(bones)) {
        if (!Number.isInteger(bone?.node) || !json.nodes?.[bone.node]) errors.push(`humanBones.${name}.node 非法`);
      }
      report.restHipsY = restHipsY(json, bones);
      if (report.restHipsY !== null && report.restHipsY < 1e-3) {
        warnings.push(`rest hips 高度过低（${report.restHipsY}），VRMA loader 会告警`);
      }
    }
  }
  if (!Array.isArray(json.animations) || json.animations.length === 0) {
    errors.push('缺少 animations');
  } else {
    json.animations.forEach((animation, index) => {
      const info = inspectAnimation(json, bin, animation, index, errors, extension);
      report.animations.push(info);
      report.tracks.channels += info.channels;
    });
  }
  if (json.extensions?.VRMC_vrm_animation?.humanoid?.humanBones) {
    const bones = json.extensions.VRMC_vrm_animation.humanoid.humanBones;
    for (const animation of json.animations ?? []) {
      for (const channel of animation.channels ?? []) {
        const node = channel.target?.node;
        const pathName = channel.target?.path;
        for (const bone of Object.values(bones)) {
          if (bone?.node === node) {
            if (pathName === 'rotation') report.tracks.rotations += 1;
            if (pathName === 'translation') report.tracks.translations += 1;
          }
        }
      }
    }
  }
  if (!report.extras?.origin || !report.extras?.license) {
    warnings.push('asset.extras 缺少 origin/license（外部素材可忽略；自创素材应登记）');
  }
  report.ok = errors.length === 0;
  return report;
}

function collectFiles(args) {
  const files = [];
  for (const arg of args) {
    const resolved = path.resolve(arg);
    if (fs.statSync(resolved).isDirectory()) {
      for (const name of fs.readdirSync(resolved).filter((n) => n.endsWith('.vrma')).sort()) {
        files.push(path.join(resolved, name));
      }
    } else {
      files.push(resolved);
    }
  }
  return files;
}

function main() {
  const rawArgs = process.argv.slice(2);
  const jsonMode = rawArgs.includes('--json');
  const args = rawArgs.filter((arg) => !arg.startsWith('--'));
  if (args.length === 0 || rawArgs.includes('--help')) {
    console.log('用法: node scripts/motion/inspect-vrma.mjs <file.vrma|目录>... [--json]');
    process.exit(args.length === 0 ? 1 : 0);
  }
  const files = collectFiles(args);
  const reports = files.map((file) => inspectVrmaBuffer(fs.readFileSync(file), { file: path.relative(process.cwd(), file) }));
  if (jsonMode) {
    console.log(JSON.stringify(reports.length === 1 ? reports[0] : reports, null, 2));
  } else {
    for (const report of reports) {
      const anim = report.animations[0];
      const status = report.ok ? 'PASS' : 'FAIL';
      console.log(
        `${status} ${report.file} | ${report.humanoidBones} 骨骼 / ${report.tracks.rotations} 旋转轨` +
          `${report.tracks.translations ? ` + ${report.tracks.translations} 位移轨` : ''} / ` +
          `${anim ? `${anim.frames} 帧 / ${anim.duration}s @${anim.fps}fps` : '无动画'} / ${report.bytes} bytes / sha256:${report.sha256.slice(0, 12)}…`,
      );
      for (const warning of report.warnings) console.log(`  WARN ${warning}`);
      for (const error of report.errors) console.log(`  ERR  ${error}`);
    }
  }
  process.exitCode = reports.every((report) => report.ok) ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
