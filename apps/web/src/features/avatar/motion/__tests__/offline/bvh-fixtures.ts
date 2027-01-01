/** 离线 BVH 管线测试的共享夹具与断言辅助 */

export const BVH = `HIERARCHY
ROOT Hips
{
  OFFSET 0 90 0
  CHANNELS 6 Xposition Yposition Zposition Zrotation Xrotation Yrotation
  JOINT Spine
  {
    OFFSET 0 20 0
    CHANNELS 3 Zrotation Xrotation Yrotation
    JOINT Neck
    {
      OFFSET 0 20 0
      CHANNELS 3 Zrotation Xrotation Yrotation
      JOINT Head
      {
        OFFSET 0 10 0
        CHANNELS 3 Zrotation Xrotation Yrotation
        End Site { OFFSET 0 5 0 }
      }
    }
  }
}
MOTION
Frames: 2
Frame Time: 0.0333333
0 90 0 0 0 0  0 0 0  0 0 0  0 0 0
0 90 0 0 0 0  0 0 0  0 0 0  0 0 30
`;

/** 复用上面的层级，替换成 count 帧、每帧头绕 Y 转 i 度的长序列 */
export function withFrames(count: number, frameTime: number): string {
  const header = BVH.slice(0, BVH.indexOf('MOTION'));
  const rows = Array.from({ length: count }, (_, i) => `0 90 0 0 0 0  0 0 0  0 0 0  0 0 ${i}`);
  return `${header}MOTION\nFrames: ${count}\nFrame Time: ${frameTime}\n${rows.join('\n')}\n`;
}

/** 复用层级，生成每帧 Hips 绕 Y 转 i 度的序列（模拟 CMU 片段里的转身） */
export function withHipsYaw(count: number, frameTime: number): string {
  const header = BVH.slice(0, BVH.indexOf('MOTION'));
  const rows = Array.from({ length: count }, (_, i) => `0 90 0 0 0 ${i}  0 0 0  0 0 0  0 0 0`);
  return `${header}MOTION\nFrames: ${count}\nFrame Time: ${frameTime}\n${rows.join('\n')}\n`;
}

export interface ParsedBvh {
  allJoints: string[];
  frames: number[][];
  channelsPerFrame: number;
  frameTime: number;
}

export interface HumanBone {
  node: number;
  path?: string;
}

export interface VrmaAnimationJson {
  extensionsUsed: string[];
  extensions: {
    VRMC_vrm_animation: {
      specVersion: string;
      humanoid: {
        humanBones: {
          head: HumanBone;
          hips: HumanBone;
          neck: HumanBone;
          spine: HumanBone;
          chest: HumanBone;
          [key: string]: HumanBone;
        };
      };
    };
  };
  animations: [
    {
      channels: [
        { target: { node: number; path?: string }; sampler: number },
        ...Array<{ target: { node: number; path?: string }; sampler: number }>,
      ];
      samplers: [{ input: number; output: number }, ...Array<{ input: number; output: number }>];
    },
    ...Array<{
      channels: Array<{ target: { node: number; path?: string }; sampler: number }>;
      samplers: Array<{ input: number; output: number }>;
    }>,
  ];
  accessors: [
    { bufferView: number; count: number; min: number[]; max: number[] },
    ...Array<{ bufferView: number; count: number; min: number[]; max: number[] }>,
  ];
  bufferViews: [{ byteOffset: number }, ...Array<{ byteOffset: number }>];
}

export type VrmaResult = { json: VrmaAnimationJson; bin: Buffer };

/** 读取某个骨骼最后一条采样四元数（VRMA 结构由构建器保证，测试内用非空断言） */
export function lastQuat(result: VrmaResult, bone: string): number[] {
  const { json, bin } = result;
  const node = json.extensions.VRMC_vrm_animation.humanoid.humanBones[bone]!.node;
  const animation = json.animations[0]!;
  const channel = animation.channels.find((item) => item.target.node === node);
  if (!channel) throw new Error(`缺少 ${bone} 的旋转轨道`);
  const accessor = json.accessors[animation.samplers[channel.sampler]!.output]!;
  const view = json.bufferViews[accessor.bufferView]!;
  const values = new Float32Array(bin.buffer, bin.byteOffset + view.byteOffset, accessor.count * 4);
  return Array.from(values.slice(values.length - 4));
}

/** 读取某个骨骼最后一条平移采样（没有平移轨道时返回 null） */
export function lastVec3(result: VrmaResult, bone: string): number[] | null {
  const { json, bin } = result;
  const node = json.extensions.VRMC_vrm_animation.humanoid.humanBones[bone]!.node;
  const animation = json.animations[0]!;
  const channel = animation.channels.find(
    (item) => item.target.node === node && item.target.path === 'translation',
  );
  if (!channel) return null;
  const accessor = json.accessors[animation.samplers[channel.sampler]!.output]!;
  const view = json.bufferViews[accessor.bufferView]!;
  const values = new Float32Array(bin.buffer, bin.byteOffset + view.byteOffset, accessor.count * 3);
  return Array.from(values.slice(values.length - 3));
}
