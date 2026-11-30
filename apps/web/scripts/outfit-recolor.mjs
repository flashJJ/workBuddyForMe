/**
 * v6.1 L3 试点：内置角色服装换色（只改 albedo 贴图）。
 *
 * 目标：在不改骨骼、网格、表情与 spring bone 的前提下，给「白布 + 米色布」
 * 的服装换一套配色（白布保冷白、米布换雾蓝），用于评估贴图级改造的上限。
 *
 * 用法（apps/web 目录）：
 *   node scripts/outfit-recolor.mjs --dry                      # 只导出预览图到 .tmp/
 *   node scripts/outfit-recolor.mjs                            # assets-src/vrm → assets-src/vrm/outfit
 *   node scripts/outfit-recolor.mjs --in <src.vrm> --out <dst.vrm>
 *   node scripts/optimize-vrm.mjs --in ../assets-src/vrm/outfit --out ../public/vrm/models
 *
 * 定位方式：优先找节点名 `up` 指向的网格 → 材质的 baseColor 贴图；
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
const inFile = resolve(argValue('in', join(HERE, '../assets-src/vrm/feibi.vrm')));
const outFile = resolve(argValue('out', join(HERE, '../assets-src/vrm/outfit/feibi.vrm')));

/** 白布保持冷白，米色布换雾蓝；数值为满亮度时的 RGB */
const PALETTE = {
  white: [248, 251, 255],
  beige: [168, 189, 210],
  /** 亮度归一化基准：贴图里布面最亮处 */
  refL: 0.94,
};

const clamp01 = (value) => Math.min(1, Math.max(0, value));
/** 平滑过渡：edge0 < edge1 时从 0 渐到 1 */
const smoothstep = (edge0, edge1, value) => {
  const t = clamp01((value - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
};

function findOutfitImage(json) {
  const node = (json.nodes ?? []).find((item) => item.name === 'up' && item.mesh !== undefined);
  const mesh = node ? json.meshes[node.mesh] : null;
  const materialIndex = mesh?.primitives?.[0]?.material;
  const material = materialIndex !== undefined ? json.materials[materialIndex] : null;
  const textureIndex = material?.pbrMetallicRoughness?.baseColorTexture?.index;
  const texture = textureIndex !== undefined ? json.textures[textureIndex] : null;
  if (texture?.source !== undefined) return { index: texture.source, how: `node up → material#${materialIndex}` };
  const fallback = (json.images ?? []).findIndex((image) => image.name === 'Image_0.001');
  return fallback >= 0 ? { index: fallback, how: 'image name Image_0.001' } : null;
}

/**
 * 逐像素双色调映射：低饱和 → 冷白，中饱和 → 雾蓝，明度决定阴影。
 * 只保留明暗信息，不做原色残差混合，避免暖色阴影与新配色叠加出脏边。
 */
function recolor(raw, channels) {
  const out = Buffer.from(raw);
  const white = PALETTE.white;
  const beige = PALETTE.beige;
  for (let i = 0; i < raw.length; i += channels) {
    const r = raw[i];
    const g = raw[i + 1];
    const b = raw[i + 2];
    const max = Math.max(r, g, b) / 255;
    const min = Math.min(r, g, b) / 255;
    const l = (max + min) / 2;
    const s = max === 0 ? 0 : (max - min) / max;
    // 0 = 白布，1 = 米色布；阈值按贴图实际饱和度分布取中段
    const t = smoothstep(0.05, 0.16, s);
    const shade = Math.min(1, Math.max(0.42, l / PALETTE.refL));
    out[i] = Math.min(255, Math.round((white[0] * (1 - t) + beige[0] * t) * shade));
    out[i + 1] = Math.min(255, Math.round((white[1] * (1 - t) + beige[1] * t) * shade));
    out[i + 2] = Math.min(255, Math.round((white[2] * (1 - t) + beige[2] * t) * shade));
  }
  return out;
}

/** 用新贴图替换目标图片的 bufferView，并重建 BIN 的 byteOffset */
async function replaceImage(json, bin, imageIndex) {
  const image = json.images[imageIndex];
  const source = imageBytes(json, bin, image);
  if (!source) throw new Error(`图片 #${imageIndex} 没有 bufferView/data URI`);
  const { data, info } = await sharp(Buffer.from(source)).raw().toBuffer({ resolveWithObject: true });
  const recolored = recolor(data, info.channels);
  const encoded = await sharp(recolored, {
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
  const found = findOutfitImage(glb.json);
  if (!found) throw new Error('未找到服装贴图（节点 up / Image_0.001）');
  console.log(`[outfit] 命中图片 #${found.index}（${found.how}）`);

  const result = await replaceImage(glb.json, glb.bin, found.index);
  const { stats } = result;
  console.log(
    `[outfit] ${stats.width}x${stats.height} 贴图 ${(stats.before / 1024).toFixed(0)}KB → ${(stats.after / 1024).toFixed(0)}KB`,
  );

  if (dry) {
    const previewDir = join(HERE, '../.tmp/outfit-preview');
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
