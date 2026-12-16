/**
 * M0c 动效分层库 T1.1：L0 骨骼运行时。
 *
 * 只认 SkeletonBone 读写句柄（adapter 负责包 three 对象），负责绑定姿态快照、
 * 当前姿态读取与写回/重置；不决定覆盖关系（那是 composer 的职责）。
 */

import { captureRestOnce, maxRestDrift } from '@wbfm/motion/runtime';
import type { BoneMask, BoneQuat } from './contracts';
import { resolveMask } from './mask';
import { copyQuat, quatIdentity } from './math';

/** 单根骨骼读写句柄；read 写入调用方提供的 out，避免每帧分配 */
export interface SkeletonBone {
  readonly name: string;
  read(out: BoneQuat): BoneQuat;
  write(quat: BoneQuat): void;
}

/** 手指局部轴族；只由明确 VRM metaVersion 标定，未知模型保持 VRM0 旧语义。 */
export type HandRig = 'vrm0' | 'vrm1';

/** 同一套空手 curl 数据在不同模型族上的 Z 方向；未知/缺省保持 VRM0。 */
export function handCurlScale(rig: HandRig | undefined): 1 | -1 {
  return rig === 'vrm1' ? -1 : 1;
}

/** 程序化手部数据以左侧为基准、右侧镜像；返回侧别 × 模型族的 curl Z 符号。 */
export function handCurlSign(side: 'left' | 'right', rig: HandRig | undefined): 1 | -1 {
  return (side === 'left' ? 1 : -1) * handCurlScale(rig) as 1 | -1;
}

/** normalized 手指骨（不含手腕）；VRMA clip 不经过此判定。 */
export function isFingerBoneName(name: string): boolean {
  return /^(?:left|right)(?:Thumb(?:Metacarpal|Proximal|Distal)|Index(?:Proximal|Intermediate|Distal)|Middle(?:Proximal|Intermediate|Distal)|Ring(?:Proximal|Intermediate|Distal)|Little(?:Proximal|Intermediate|Distal))$/.test(name);
}

/**
 * v6.6：骨骼局部轴相对身体语义的镜像。
 * VRM0 经 rotateVRM0 后归一化骨骼的 +X/+Z 与 VRM1 相反，
 * 躯干俯仰/侧倾在应用姿势时按此取反；手部姿势按手骨局部轴编写，不参与。
 */
export interface RigFrame {
  x: 1 | -1;
  z: 1 | -1;
  /** 手指局部轴独立于躯干镜像；缺省保持 VRM0 手型数据语义。 */
  handRig?: HandRig;
}

const DEFAULT_RIG_FRAME: RigFrame = { x: 1, z: 1 };

export class Skeleton {
  private readonly bones = new Map<string, SkeletonBone>();
  private readonly base = new Map<string, BoneQuat>();
  /** mixer/clip 本帧写入的姿态（叠加前快照） */
  private readonly frame = new Map<string, BoneQuat>();
  /** 纯 mixer 基准；overrideFrame 只改 frame，不污染下一次 mixer 前恢复 */
  private readonly mixerFrame = new Map<string, BoneQuat>();
  private readonly scratch: BoneQuat = quatIdentity({ x: 0, y: 0, z: 0, w: 1 });

  constructor(
    bones: Iterable<SkeletonBone>,
    readonly rigFrame: Readonly<RigFrame> = DEFAULT_RIG_FRAME,
  ) {
    for (const bone of bones) this.bones.set(bone.name, bone);
  }

  get size(): number {
    return this.bones.size;
  }

  has(name: string): boolean {
    return this.bones.has(name);
  }

  get(name: string): SkeletonBone | undefined {
    return this.bones.get(name);
  }

  /**
   * 捕获 REST；默认仅首次有效。模型热替换/明确重建时传 rebuild=true。
   * fit/resize/cameraRig/setChibi 不得传 rebuild，更不能在握姿中强制刷新。
   */
  capture(names?: readonly string[], options: { rebuild?: boolean } = {}): boolean {
    return captureRestOnce(this.base, this, names ?? this.bones.keys(), options);
  }

  /** 当前姿态相对 REST 的最大角差（弧度），供 trace/测试使用 */
  restDrift(names?: readonly string[]): number {
    return maxRestDrift(this.base, this, names ?? this.base.keys());
  }

  /** 只读 REST 摘要（FNV 仅日志关联，不含当前姿态）；用于核对 fit/refit/resize 不刷新 REST。 */
  restDigest(names?: readonly string[]): { bones: number; hash: string } {
    let hash = 2166136261;
    let bones = 0;
    for (const name of names ?? this.bones.keys()) {
      const base = this.base.get(name);
      if (!base) continue;
      bones += 1;
      const text = `${name}:${base.x.toFixed(6)},${base.y.toFixed(6)},${base.z.toFixed(6)},${base.w.toFixed(6)};`;
      for (let i = 0; i < text.length; i += 1) {
        hash ^= text.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
      }
    }
    return { bones, hash: (hash >>> 0).toString(16).padStart(8, '0') };
  }

  /** 捕获本帧叠加前的姿态；composer 每帧先 restoreFrame 再写入 */
  captureFrame(names?: readonly string[]): void {
    this.snapshotInto(this.frame, names);
  }

  /** 在行为重置/合成前捕获 mixer 的真实输出，供下一帧静止轨道恢复 */
  captureMixerFrame(names?: readonly string[]): void {
    this.snapshotInto(this.mixerFrame, names);
  }

  baseOf(name: string): Readonly<BoneQuat> | undefined {
    return this.base.get(name);
  }

  frameOf(name: string): Readonly<BoneQuat> | undefined {
    return this.frame.get(name);
  }

  /** mixer 前恢复纯 clip 姿态，不恢复行为交叉淡化的临时 frame 覆盖 */
  restoreMixerFrame(): void {
    for (const [name, frame] of this.mixerFrame) this.bones.get(name)?.write(frame);
  }

  /** 读当前姿态到 out；骨骼或 base 不存在时返回 false */
  read(name: string, out: BoneQuat): boolean {
    const bone = this.bones.get(name);
    if (!bone) return false;
    bone.read(out);
    return true;
  }

  write(name: string, quat: BoneQuat): boolean {
    const bone = this.bones.get(name);
    if (!bone) return false;
    bone.write(quat);
    return true;
  }

  /** 恢复绑定姿态；无 base 的骨骼跳过 */
  reset(names?: readonly string[]): void {
    for (const name of names ?? this.base.keys()) {
      const bone = this.bones.get(name);
      const base = this.base.get(name);
      if (bone && base) bone.write(base);
    }
  }

  /** 把帧快照写回，清掉上一帧的叠加（composer 每帧调用） */
  restoreFrame(names?: readonly string[]): void {
    for (const name of names ?? this.frame.keys()) {
      const bone = this.bones.get(name);
      const frame = this.frame.get(name);
      if (bone && frame) bone.write(frame);
    }
  }

  /** 覆盖帧快照中的指定骨骼：交叉淡化时用上一姿势作为本帧基准 */
  overrideFrame(entries: Iterable<readonly [string, Readonly<BoneQuat>]>): void {
    for (const [name, quat] of entries) {
      this.frame.set(name, { x: quat.x, y: quat.y, z: quat.z, w: quat.w });
    }
  }

  /** 只恢复 mask 命中的骨骼，未声明部分保持现状 */
  resetMask(mask: BoneMask): void {
    this.reset(this.namesForMask(mask));
  }

  /** mask 命中的骨骼中，实际存在于本次绑定里的名单 */
  namesForMask(mask: BoneMask): string[] {
    return resolveMask(mask).filter((name) => this.bones.has(name));
  }

  private snapshotInto(store: Map<string, BoneQuat>, names?: readonly string[]): void {
    for (const name of names ?? this.bones.keys()) {
      const bone = this.bones.get(name);
      if (!bone) continue;
      const snapshot = store.get(name) ?? { x: 0, y: 0, z: 0, w: 1 };
      store.set(name, copyQuat(snapshot, bone.read(this.scratch)));
    }
  }
}
