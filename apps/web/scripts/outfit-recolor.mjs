/**
 * v6.1 L3：内置角色服装换色（只改 albedo 贴图）。
 *
 * 目标：在不改骨骼、网格、表情与 spring bone 的前提下，用双色调映射给三席服装换配色：
 * - feibi：白上衣保持冷白，米色半裙 → 雾蓝；
 * - xuetuan：白裙 → 海盐浅蓝白，浅蓝滚边 → 深海蓝；
 * - rankaluli：白 T → 奶油白，蓝色短裤 → 海军蓝。
 *
 * 用法（apps/web 目录）：
 *   node scripts/outfit-recolor.mjs --model feibi --dry     # 预览图写到 .tmp/outfit-preview/<model>/
 *   node scripts/outfit-recolor.mjs --model feibi           # assets-src/vrm → assets-src/vrm/outfit
 *   node scripts/outfit-recolor.mjs --model xuetuan
 *   node scripts/outfit-recolor.mjs --model rankaluli
 *   node scripts/outfit-recolor.mjs --model xuetuan --light 226,232,246 --accent 70,92,150 --texture-out public/vrm/outfits/xuetuan-night.webp
 *   node scripts/optimize-vrm.mjs --in assets-src/vrm/outfit --out public/vrm/models
 *
 * 定位方式：按模型预设的节点名（默认 `up`）找网格 → 材质的 baseColor 贴图；
 * 找不到时回退到图片名 `Image_0.001`。找不到就报错退出，绝不盲改。
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { align4, imageBytes, parseGlb, writeGlb } from './lib/vrm-glb.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const argValue = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? (args[i + 1] ?? fallback) : fallback;
};
const dry = args.includes('--dry');
const model = argValue('model', 'feibi');
/** v6.2 M4：允许覆盖配色，用于生成衣橱变体（如雪团夜蓝） */
const parseRgb = (value, fallback) => {
  if (!value) return fallback;
  const parts = value.split(',').map((item) => Number(item.trim()));
  if (parts.length !== 3 || parts.some((item) => !Number.isFinite(item))) {
    throw new Error(`颜色格式应为 r,g,b：${value}`);
  }
  return parts;
};

/**
 * 每席的服装节点与配色：light/accent 为满亮度时的 RGB，
 * 低饱和布面映射到 light，中高饱和布面映射到 accent，明度决定阴影。
 */
const MODELS = {
  feibi: {
    node: 'up',
    label: '白上衣保持冷白，米色半裙换雾蓝',
    light: [248, 251, 255],
    accent: [168, 189, 210],
    refL: 0.94,
  },
  xuetuan: {
    node: 'up',
    label: '白裙换海盐浅蓝白，浅蓝滚边换深海蓝',
    light: [226, 243, 252],
    accent: [74, 120, 178],
    refL: 0.94,
  },
  rankaluli: {
    node: 'up',
    label: '白 T 换奶油白，蓝色短裤换海军蓝',
    light: [247, 244, 236],
    accent: [92, 122, 170],
    refL: 0.94,
  },
};

const basePreset = MODELS[model];
if (!basePreset) throw new Error(`未知模型 ${model}（可选：${Object.keys(MODELS).join(' / ')}）`);
const preset = {
  ...basePreset,
  light: parseRgb(argValue('light', ''), basePreset.light),
  accent: parseRgb(argValue('accent', ''), basePreset.accent),
};
const inFile = resolve(argValue('in', join(HERE, `../assets-src/vrm/${model}.vrm`)));
const outFile = resolve(argValue('out', join(HERE, `../assets-src/vrm/outfit/${model}.vrm`)));

const clamp01 = (value) => Math.min(1, Math.max(0, value));
/** 平滑过渡：edge0 < edge1 时从 0 渐到 1 */
const smoothstep = (edge0, edge1, value) => {
  const t = clamp01((value - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
};

function findOutfitImage(json, nodeName) {
  const node = (json.nodes ?? []).find((item) => item.name === nodeName && item.mesh !== undefined);
  const mesh = node ? json.meshes[node.mesh] : null;
  const materialIndex = mesh?.primitives?.[0]?.material;
  const material = materialIndex !== undefined ? json.materials[materialIndex] : null;
  const textureIndex = material?.pbrMetallicRoughness?.baseColorTexture?.index;
  const texture = textureIndex !== undefined ? json.textures[textureIndex] : null;
  if (texture?.source !== undefined) {
    return { index: texture.source, how: `node ${nodeName} → material#${materialIndex}` };
  }
  const fallback = (json.images ?? []).findIndex((image) => image.name === 'Image_0.001');
  return fallback >= 0 ? { index: fallback, how: 'image name Image_0.001' } : null;
}

/**
 * 逐像素双色调映射：低饱和 → light，中饱和 → accent，明度决定阴影。
 * 只保留明暗信息，不做原色残差混合，避免暖色阴影与新配色叠加出脏边。
 */
function recolor(raw, channels) {
  const out = Buffer.from(raw);
  const { light, accent, refL } = preset;
  for (let i = 0; i < raw.length; i += channels) {
    const r = raw[i];
    const g = raw[i + 1];
    const b = raw[i + 2];
    const max = Math.max(r, g, b) / 255;
    const min = Math.min(r, g, b) / 255;
    const l = (max + min) / 2;
    const s = max === 0 ? 0 : (max - min) / max;
    const t = smoothstep(0.05, 0.16, s);
    const shade = Math.min(1, Math.max(0.42, l / refL));
    out[i] = Math.min(255, Math.round((light[0] * (1 - t) + accent[0] * t) * shade));
    out[i + 1] = Math.min(255, Math.round((light[1] * (1 - t) + accent[1] * t) * shade));
    out[i + 2] = Math.min(255, Math.round((light[2] * (1 - t) + accent[2] * t) * shade));
  }
  return out;
}

/** 用新贴图替换目标图片的 bufferView，并重建 BIN 的 byteOffset */
async function replaceImage(json, bin, imageIndex) {
  const image = json.images[imageIndex];
  const source = imageBytes(json, bin, image);
  if (!source) throw new Error(`图片 #${imageIndex} 没有 bufferView/data URI`);
  const { data, info } = await sharp(Buffer.from(source)).raw().toBuffer({ resolveWithObject: true });
  const encoded = await sharp(recolor(data, info.channels), {
    raw: { width: info.width, height: info.height, channels: info.channels },
  })
    .png({ compressionLevel: 9 })
    .toBuffer();

  const targetView = image.bufferView;
  const chunks = [];
  const nextViews = [];
  let cursor = 0;
  json.bufferViews.forEach((view, index) => {
    const length = index === targetView ? encoded.length : view.byteLength;
    const padded = align4(length);
    const buffer = Buffer.alloc(padded, 0);
    if (index === targetView) encoded.copy(buffer);
    else bin.subarray(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength).copy(buffer);
    chunks.push(buffer);
    nextViews.push({ ...view, byteOffset: cursor, byteLength: length });
    cursor += padded;
  });
  image.mimeType = 'image/png';
  const nextBin = Buffer.concat(chunks);
  return {
    json: { ...json, bufferViews: nextViews, buffers: [{ byteLength: nextBin.length }] },
    bin: nextBin,
    stats: { width: info.width, height: info.height, before: source.length, after: encoded.length },
  };
}

(async () => {
  const glb = parseGlb(readFileSync(inFile), inFile);
  const found = findOutfitImage(glb.json, preset.node);
  if (!found) throw new Error(`未找到服装贴图（节点 ${preset.node} / Image_0.001）`);
  console.log(`[outfit] ${model}：命中图片 #${found.index}（${found.how}），${preset.label}`);

  const textureOut = argValue('texture-out', '');
  const source = imageBytes(glb.json, glb.bin, glb.json.images[found.index]);
  if (textureOut) {
    // v6.2 M4：衣橱变体只导出 albedo 贴图（运行时替换材质贴图，不复制整份 VRM）
    const size = Math.max(256, Number(argValue('size', 1024)) || 1024);
    const quality = Math.min(100, Math.max(40, Number(argValue('quality', 90)) || 90));
    const { data, info } = await sharp(Buffer.from(source)).raw().toBuffer({ resolveWithObject: true });
    const out = resolve(textureOut);
    mkdirSync(dirname(out), { recursive: true });
    await sharp(recolor(data, info.channels), {
      raw: { width: info.width, height: info.height, channels: info.channels },
    })
      .resize(size, size, { fit: 'fill' })
      .webp({ quality })
      .toFile(out);
    console.log(`[outfit] 贴图变体 ${out}（${size}px webp q${quality}）`);
    return;
  }

  const result = await replaceImage(glb.json, glb.bin, found.index);
  const { stats } = result;
  console.log(
    `[outfit] ${stats.width}x${stats.height} 贴图 ${(stats.before / 1024).toFixed(0)}KB → ${(stats.after / 1024).toFixed(0)}KB`,
  );

  if (dry) {
    const previewDir = join(HERE, `../.tmp/outfit-preview/${model}`);
    mkdirSync(previewDir, { recursive: true });
    // 预览与写入走同一条换色逻辑，便于肉眼核对后再落盘
    const source = imageBytes(glb.json, glb.bin, glb.json.images[found.index]);
    const { data, info } = await sharp(Buffer.from(source)).raw().toBuffer({ resolveWithObject: true });
    const previewPath = join(previewDir, 'outfit-after.png');
    await sharp(recolor(data, info.channels), {
      raw: { width: info.width, height: info.height, channels: info.channels },
    })
      .png()
      .toFile(previewPath);
    console.log(`[outfit] 预览图 ${previewPath}`);
    return;
  }

  mkdirSync(dirname(outFile), { recursive: true });
  writeFileSync(outFile, writeGlb(result.json, result.bin));
  console.log(`[outfit] 已写出 ${outFile}`);
})();
