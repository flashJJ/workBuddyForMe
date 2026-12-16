import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { HEAD_CHAIN_LIMITS } from '../../constraints';
import { clampHeadChain, measureBoneComposite, measureHeadChain } from '../../../pose/head-limit';
import type { NormalizedBoneRef } from '../../../pose/bones';

/**
 * v6.18 B-123：头颈合成限位的运行时裁剪。
 *
 * 用例只依赖骨骼节点与绑定姿态，不加载模型：
 * - 单骨合规但合成超限时必须被裁剪；
 * - VRM0 的 rig 镜像（x/z = -1）按体轴语义折算；
 * - 裁剪不能吃掉 yaw（转头/瞥视）。
 */

function bone(name: string, x = 0, y = 0, z = 0): NormalizedBoneRef {
  const node = new THREE.Object3D();
  node.quaternion.setFromEuler(new THREE.Euler(x, y, z, 'XYZ'));
  return { name, node, baseQuat: new THREE.Quaternion() };
}

function round(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

describe('头颈合成限位（运行时）', () => {
  it('单骨合规但合成俯仰超限时裁到上限', () => {
    const neck = bone('neck', 0.5);
    const head = bone('head', 0.4);
    expect(clampHeadChain(neck, head)).toBe(true);
    const measured = measureHeadChain(neck, head);
    expect(round(measured.pitch)).toBe(HEAD_CHAIN_LIMITS.pitch);
    // 优先削 head，neck 保持原值
    expect(round(new THREE.Euler().setFromQuaternion(neck.node.quaternion, 'XYZ').x)).toBe(0.5);
  });

  it('未超限时不动骨骼', () => {
    const neck = bone('neck', 0.35);
    const head = bone('head', 0.3);
    const before = head.node.quaternion.clone();
    expect(clampHeadChain(neck, head)).toBe(false);
    expect(head.node.quaternion.equals(before)).toBe(true);
  });

  it('VRM0 rig 镜像下按体轴语义计算（局部轴取反）', () => {
    const rig = { x: -1, z: -1 } as const;
    const neck = bone('neck', -0.5);
    const head = bone('head', -0.4);
    expect(measureHeadChain(neck, head, rig).pitch).toBeCloseTo(0.9, 6);
    expect(clampHeadChain(neck, head, rig)).toBe(true);
    expect(round(measureHeadChain(neck, head, rig).pitch)).toBe(HEAD_CHAIN_LIMITS.pitch);
  });

  it('measureBoneComposite 只读实际骨骼四元数与相对 REST 合成角，缺失保持 null', () => {
    const head = bone('head', -0.1, 0.15, -0.05);
    const neck = bone('neck', 0.2, 0.1, 0.05);
    const spine = bone('spine', 0, 0.3, 0);
    const map = new Map<string, NormalizedBoneRef>([['head', head], ['neck', neck], ['spine', spine]]);
    const read = measureBoneComposite(map);
    expect(read.head?.yaw).toBeCloseTo(0.15, 6);
    expect(read.head?.pitch).toBeCloseTo(-0.1, 6);
    expect(read.head?.roll).toBeCloseTo(-0.05, 6);
    expect(read.head?.quat).toEqual(head.node.quaternion.toArray());
    expect(read.chain?.yaw).toBeCloseTo(0.25, 6);
    expect(read.chain?.pitch).toBeCloseTo(measureHeadChain(neck, head).pitch, 6);
    expect(read.chain?.roll).toBeCloseTo(measureHeadChain(neck, head).roll, 6);
    expect(read.spine?.yaw).toBeCloseTo(0.3, 6);
    const mirrored = measureBoneComposite(new Map([['head', bone('head', -0.2, 0.1, -0.1)]]), { x: -1, z: -1 });
    expect(mirrored.head?.pitch).toBeCloseTo(0.2, 6);
    expect(mirrored.head?.roll).toBeCloseTo(0.1, 6);
    expect(mirrored.head?.yaw).toBeCloseTo(0.1, 6);
    expect(mirrored.chain).toBeNull();
    expect(mirrored.neck).toBeNull();
  });

  it('侧倾同样按合成值裁剪，且保留 yaw', () => {
    const neck = bone('neck', 0, 0.25, 0.2);
    const head = bone('head', 0, -0.3, 0.2);
    expect(clampHeadChain(neck, head)).toBe(true);
    expect(round(measureHeadChain(neck, head).roll)).toBe(HEAD_CHAIN_LIMITS.roll);
    const headEuler = new THREE.Euler().setFromQuaternion(head.node.quaternion, 'XYZ');
    expect(headEuler.y).toBeCloseTo(-0.3, 6);
  });
});
