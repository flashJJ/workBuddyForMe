import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { VRM } from '@pixiv/three-vrm';
import {
  capVrmTextures,
  estimateTextureVramMB,
  textureTargetSize,
  VRM_TEXTURE_MAX_SIZE,
} from '../vrm-texture-budget';

function bitmapTexture(width: number, height: number): THREE.Texture {
  const texture = new THREE.Texture();
  texture.image = { width, height } as unknown as HTMLImageElement;
  return texture;
}

function fakeVrm(materials: THREE.Material[]): Pick<VRM, 'scene'> {
  const scene = new THREE.Object3D();
  materials.forEach((material, index) => {
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
    mesh.name = `mesh-${index}`;
    scene.add(mesh);
  });
  return { scene } as unknown as Pick<VRM, 'scene'>;
}

/** 无 DOM 环境的绘制桩：直接把 image 换成目标尺寸的占位对象 */
const fakeDraw = vi.fn((texture: THREE.Texture, size: { width: number; height: number }) => {
  texture.image = { width: size.width, height: size.height } as unknown as HTMLImageElement;
  texture.needsUpdate = true;
  return true;
});

describe('v6.1 L4：VRM 贴图降载', () => {
  it('等比缩到最长边上限，未超限不动', () => {
    expect(textureTargetSize(4096, 4096, 1024)).toEqual({ width: 1024, height: 1024 });
    expect(textureTargetSize(2048, 1024, 1024)).toEqual({ width: 1024, height: 512 });
    expect(textureTargetSize(800, 600, 1024)).toBeNull();
    // 非 1:1 且短边也超限时仍按最长边算
    expect(textureTargetSize(4096, 2048, 1024)).toEqual({ width: 1024, height: 512 });
    expect(textureTargetSize(4096, 4096, 0)).toBeNull();
  });

  it('显存估算按 RGBA8 + mipmap', () => {
    expect(estimateTextureVramMB(4096 * 4096)).toBeCloseTo(85.1, 1);
    expect(estimateTextureVramMB(0)).toBe(0);
  });

  it('超限贴图就地缩小，材质引用与采样参数不变', () => {
    const big = bitmapTexture(4096, 4096);
    big.wrapS = THREE.RepeatWrapping;
    big.colorSpace = THREE.SRGBColorSpace;
    const small = bitmapTexture(512, 512);
    const material = new THREE.MeshStandardMaterial({ map: big, normalMap: small });
    const vrm = fakeVrm([material]);

    const result = capVrmTextures(vrm, VRM_TEXTURE_MAX_SIZE, fakeDraw);

    expect(result.capped).toBe(1);
    expect(result.total).toBe(2);
    expect(result.beforeMB).toBeGreaterThan(result.afterMB);
    expect(material.map).toBe(big);
    expect((big.image as { width: number }).width).toBe(1024);
    expect(big.wrapS).toBe(THREE.RepeatWrapping);
    expect(big.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(big.version).toBeGreaterThan(0);
    expect((small.image as { width: number }).width).toBe(512);
  });

  it('MToon 风格的原型 getter 贴图也能被收集', () => {
    const matcap = bitmapTexture(2048, 2048);
    class MtoonLike extends THREE.Material {
      get matcapTexture(): THREE.Texture {
        return matcap;
      }
    }
    const vrm = fakeVrm([new MtoonLike()]);

    const result = capVrmTextures(vrm, 1024, fakeDraw);

    expect(result.total).toBe(1);
    expect(result.capped).toBe(1);
    expect((matcap.image as { width: number }).width).toBe(1024);
  });

  it('数据贴图跳过，绘制失败时保留原图', () => {
    const data = new THREE.DataTexture(new Uint8Array(4), 1, 1);
    const fail = bitmapTexture(4096, 4096);
    const vrm = fakeVrm([
      new THREE.MeshBasicMaterial({ map: fail }),
      new THREE.MeshBasicMaterial({ map: data }),
    ]);

    const result = capVrmTextures(vrm, 1024, () => false);

    // 只有 fail 参与统计（DataTexture 被挡住），且绘制失败时不改 image
    expect(result.total).toBe(1);
    expect(result.capped).toBe(0);
    expect((fail.image as { width: number }).width).toBe(4096);
  });
});
