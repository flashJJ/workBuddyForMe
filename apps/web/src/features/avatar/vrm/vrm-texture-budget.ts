/**
 * v6.1 L4：VRM 贴图降载。
 *
 * 三席内置模型共 150 张 1024–4096 贴图，按 RGBA8 + mipmap 估算约 1.6GB 显存，
 * 是舞台内存压力的主因。模型加载后把超过上限的贴图等比缩小并就地替换 image，
 * 采样参数（wrap/filter/colorSpace/flipY）全部保留，材质引用不变。
 */
import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';

/** 单张贴图最长边上限（像素）；1024 对舞台全身像足够，脸/眼贴图本身即 ≤1024 */
export const VRM_TEXTURE_MAX_SIZE = 1024;

export interface TextureBudgetResult {
  /** 实际缩小的贴图数 */
  capped: number;
  /** 参与统计的位图贴图数 */
  total: number;
  /** 估算显存（MB，RGBA8 + mipmap） */
  beforeMB: number;
  afterMB: number;
}

/** 把贴图缩到目标尺寸；返回 false 表示当前环境无法绘制（保留原图） */
export type DrawTexture = (texture: THREE.Texture, size: { width: number; height: number }) => boolean;

/** 等比缩到最长边 ≤ maxSize；未超限或参数非法返回 null */
export function textureTargetSize(
  width: number,
  height: number,
  maxSize: number = VRM_TEXTURE_MAX_SIZE,
): { width: number; height: number } | null {
  const longest = Math.max(width, height);
  if (maxSize <= 0 || longest <= maxSize) return null;
  const ratio = maxSize / longest;
  return {
    width: Math.max(1, Math.round(width * ratio)),
    height: Math.max(1, Math.round(height * ratio)),
  };
}

/** RGBA8 + mipmap（约 +33%）的显存估算 */
export function estimateTextureVramMB(pixels: number): number {
  return (pixels * 4 * 1.33) / 1048576;
}

/** 位图贴图尺寸；DataTexture / CompressedTexture / CubeTexture 不参与降载 */
function bitmapSize(texture: THREE.Texture): { width: number; height: number } | null {
  const flags = texture as unknown as {
    isDataTexture?: boolean;
    isCompressedTexture?: boolean;
    isCubeTexture?: boolean;
  };
  if (flags.isDataTexture || flags.isCompressedTexture || flags.isCubeTexture) return null;
  const image = texture.image as { width?: unknown; height?: unknown } | null | undefined;
  const width = image?.width;
  const height = image?.height;
  if (typeof width !== 'number' || typeof height !== 'number' || width <= 0 || height <= 0) {
    return null;
  }
  return { width, height };
}

function drawTextureToCanvas(
  texture: THREE.Texture,
  size: { width: number; height: number },
): boolean {
  if (typeof document === 'undefined') return false;
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  try {
    ctx.drawImage(texture.image as CanvasImageSource, 0, 0, size.width, size.height);
  } catch {
    // 跨域/已释放的 ImageBitmap 无法绘制：保留原图，宁可占显存也不黑模
    return false;
  }
  texture.image = canvas;
  texture.needsUpdate = true;
  return true;
}

/**
 * 常见贴图槽位。VRM 的 MToon 用原型 getter 暴露贴图（不在自有可枚举属性里），
 * 只遍历 Object.values 会一个都拿不到，所以按槽位名显式读取。
 */
const TEXTURE_SLOTS = [
  'map',
  'normalMap',
  'emissiveMap',
  'alphaMap',
  'aoMap',
  'lightMap',
  'bumpMap',
  'envMap',
  'matcapTexture',
  'shadeMultiplyTexture',
  'rimMultiplyTexture',
  'outlineWidthMultiplyTexture',
  'uvAnimationMaskTexture',
  'sphericalNormalTexture',
] as const;

/** 收集材质上所有贴图（MToon 的 map / shadeMultiplyTexture / matcap 等一并覆盖） */
function collectTextures(vrm: Pick<VRM, 'scene'>): Set<THREE.Texture> {
  const textures = new Set<THREE.Texture>();
  vrm.scene.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (!(mesh as unknown as { isMesh?: boolean }).isMesh) return;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const material of materials) {
      if (!material) continue;
      const slots = material as unknown as Record<string, unknown>;
      for (const slot of TEXTURE_SLOTS) {
        const value = slots[slot];
        if (value instanceof THREE.Texture) textures.add(value);
      }
      // 兜底：自定义材质挂在自有属性上的贴图
      for (const value of Object.values(material)) {
        if (value instanceof THREE.Texture) textures.add(value);
      }
    }
  });
  return textures;
}

/**
 * 按上限缩小 VRM 场景中所有超限位图贴图（就地替换 image，保留贴图对象）。
 * @param draw 可注入绘制实现（单测无 DOM）
 */
export function capVrmTextures(
  vrm: Pick<VRM, 'scene'>,
  maxSize: number = VRM_TEXTURE_MAX_SIZE,
  draw: DrawTexture = drawTextureToCanvas,
): TextureBudgetResult {
  const textures = collectTextures(vrm);
  let capped = 0;
  let total = 0;
  let beforePx = 0;
  let afterPx = 0;

  for (const texture of textures) {
    const size = bitmapSize(texture);
    if (!size) continue;
    total += 1;
    beforePx += size.width * size.height;
    const target = textureTargetSize(size.width, size.height, maxSize);
    if (target && draw(texture, target)) {
      capped += 1;
      afterPx += target.width * target.height;
    } else {
      afterPx += size.width * size.height;
    }
  }

  return {
    capped,
    total,
    beforeMB: Math.round(estimateTextureVramMB(beforePx) * 10) / 10,
    afterMB: Math.round(estimateTextureVramMB(afterPx) * 10) / 10,
  };
}
