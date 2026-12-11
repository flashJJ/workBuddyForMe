import { describe, expect, it } from 'vitest';
import {
  LivelinessLayer, nextBreathPeriod, supportFactor,
  BREATH_PERIOD_MIN_S, BREATH_PERIOD_MAX_S, type LivelinessParams,
} from '../../liveliness';
import { Skeleton, type SkeletonBone } from '../../skeleton';
import type { BoneQuat } from '../../contracts';

const NAMES = ['spine', 'chest', 'leftShoulder', 'rightShoulder', 'leftUpperArm', 'rightUpperArm'] as const;

function makeRig(): {
  skeleton: Skeleton; angles: () => number[];
  quat: (name: string, out: BoneQuat) => boolean;
} {
  const store = new Map<string, BoneQuat>();
  const bones: SkeletonBone[] = NAMES.map((name) => ({
    name,
    read(out: BoneQuat): BoneQuat {
      const q = store.get(name) ?? { x: 0, y: 0, z: 0, w: 1 };
      out.x = q.x;
      out.y = q.y;
      out.z = q.z;
      out.w = q.w;
      return out;
    },
    write(quat: BoneQuat): void {
      store.set(name, { x: quat.x, y: quat.y, z: quat.z, w: quat.w });
    },
  }));
  const skeleton = new Skeleton(bones);
  skeleton.capture(NAMES);
  const angles = () =>
    NAMES.map((name) => {
      const q = store.get(name);
      if (!q) return 0;
      return 2 * Math.acos(Math.min(1, Math.abs(q.w)));
    });
  const quat = (name: string, out: BoneQuat) => skeleton.read(name, out);
  return { skeleton, angles, quat };
}

function params(patch: Partial<LivelinessParams> = {}): LivelinessParams {
  return { tension: 0, asymmetry: 0, breathMix: 0, microMotion: 0, ...patch };
}

describe('supportFactor（重心支撑校验）', () => {
  it('双脚连线附近为 1，远离为 0，中间线性过渡', () => {
    // 双脚在 x=±0.1，髋在原点 → 距离 0，完全在支撑内
    expect(supportFactor(0, 0, -0.1, 0, 0.1, 0)).toBe(1);
    // 0.25 已超出半宽 0.09，距离 0.15 → 约 0.57
    expect(supportFactor(0.25, 0, -0.1, 0, 0.1, 0)).toBeGreaterThan(0.3);
    expect(supportFactor(0.25, 0, -0.1, 0, 0.1, 0)).toBeLessThan(0.7);
    expect(supportFactor(0.5, 0, -0.1, 0, 0.1, 0)).toBe(0);
  });

  it('双脚重合时退化为点支撑，不会出现 NaN', () => {
    expect(supportFactor(0, 0, 0, 0, 0, 0)).toBe(1);
    expect(Number.isNaN(supportFactor(0.2, 0, 0, 0, 0, 0))).toBe(false);
  });
});

describe('LivelinessLayer（呼吸 / 不对称 / 微扰）', () => {
  it('呼吸会让脊柱产生小幅旋转，且不会累积漂移', () => {
    const { skeleton, angles } = makeRig();
    const layer = new LivelinessLayer();
    let max = 0;
    for (let i = 0; i < 600; i += 1) {
      layer.update(skeleton, params({ breathMix: 1 }), 1 / 60, 1);
      max = Math.max(max, ...angles());
    }
    expect(max).toBeGreaterThan(0.001);
    expect(max).toBeLessThan(0.05);
  });

  it('tension 越高幅度越小（呼吸变浅 + 微扰关闭）', () => {
    const run = (tension: number) => {
      const { skeleton, angles } = makeRig();
      const layer = new LivelinessLayer();
      let sum = 0;
      for (let i = 0; i < 240; i += 1) {
        layer.update(skeleton, params({ breathMix: 1, microMotion: 1, tension }), 1 / 60, 1);
        sum += angles().reduce((a, b) => a + b, 0);
      }
      return sum;
    };
    expect(run(1)).toBeLessThan(run(0));
  });

  it('睡眠时关闭不对称与微扰，只保留呼吸', () => {
    const run = (sleeping: boolean) => {
      const { skeleton, angles } = makeRig();
      const layer = new LivelinessLayer();
      let sum = 0;
      for (let i = 0; i < 180; i += 1) {
        layer.update(skeleton, params({ breathMix: 1, asymmetry: 1 }), 1 / 60, 1, sleeping);
        sum += angles().reduce((a, b) => a + b, 0);
      }
      return sum;
    };
    expect(run(true)).toBeLessThan(run(false));
  });

  it('呼吸周期游走有界，同种子的姿态序列可复现', () => {
    let period = 3.8;
    for (const random of [0, 0.2, 0.7, 1]) {
      period = nextBreathPeriod(random, period);
      expect(period).toBeGreaterThanOrEqual(BREATH_PERIOD_MIN_S);
      expect(period).toBeLessThanOrEqual(BREATH_PERIOD_MAX_S);
    }
    const run = (seed: number) => {
      const { skeleton, angles } = makeRig();
      const layer = new LivelinessLayer(seed);
      for (let i = 0; i < 600; i += 1) layer.update(skeleton, params({ breathMix: 1, asymmetry: 0.6 }), 1 / 60, 1);
      return angles();
    };
    expect(run(7)).toEqual(run(7));
    expect(run(7)).not.toEqual(run(8));
  });

  it('说话时呼吸幅度低于同参数安静状态', () => {
    const run = (speaking: boolean) => {
      const { skeleton, angles } = makeRig();
      const layer = new LivelinessLayer(11);
      let sum = 0;
      for (let i = 0; i < 360; i += 1) {
        layer.update(skeleton, params({ breathMix: 1 }), 1 / 60, 1, false, speaking);
        sum += angles()[1] ?? 0;
      }
      return sum;
    };
    expect(run(true)).toBeLessThan(run(false) * 0.8);
  });

  it('姿态池轮换连续，20 秒内没有硬切跳变或 NaN', () => {
    const { skeleton, angles } = makeRig();
    const layer = new LivelinessLayer(3);
    let previous = angles()[1] ?? 0;
    let maxStep = 0;
    for (let i = 0; i < 1200; i += 1) {
      layer.update(skeleton, params({ asymmetry: 1 }), 1 / 60, 1);
      const current = angles()[1] ?? 0;
      maxStep = Math.max(maxStep, Math.abs(current - previous));
      expect(Number.isFinite(current)).toBe(true);
      previous = current;
    }
    expect(maxStep).toBeLessThan(0.002);
    layer.update(skeleton, params({ breathMix: 1 }), 10, 1);
    layer.update(skeleton, params({ breathMix: 1 }), 0, 1);
    expect(angles().every(Number.isFinite)).toBe(true);
  });

  it('每帧 reset 脊柱后从本帧基准叠加，不把上帧增量误当外部姿态', () => {
    const { skeleton, quat } = makeRig();
    const layer = new LivelinessLayer(7);
    const identity = { x: 0, y: 0, z: 0, w: 1 };
    const current = { ...identity };
    let maxAngle = 0;
    for (let i = 0; i < 240; i += 1) {
      skeleton.write('spine', identity);
      skeleton.captureFrame(['spine']);
      layer.update(skeleton, params({ breathMix: 1 }), 1 / 60, 1);
      quat('spine', current);
      maxAngle = Math.max(maxAngle, 2 * Math.acos(Math.min(1, Math.abs(current.w))));
      expect(Number.isFinite(current.w)).toBe(true);
    }
    expect(maxAngle).toBeGreaterThan(0.003);
    expect(maxAngle).toBeLessThan(0.03);
  });

  it('20 次姿态池轮换保持连续且实际改变脊柱目标', () => {
    const { skeleton, quat } = makeRig();
    const layer = new LivelinessLayer(3);
    const q = { x: 0, y: 0, z: 0, w: 1 };
    let previous = 0;
    let maxStep = 0;
    const holdAngles: number[] = [];
    for (let frame = 0; frame < 60 * 18 * 21; frame += 1) {
      layer.update(skeleton, params({ asymmetry: 1 }), 1 / 60, 1);
      quat('spine', q);
      const angleZ = 2 * Math.atan2(q.z, q.w);
      if (frame > 0) maxStep = Math.max(maxStep, Math.abs(angleZ - previous));
      previous = angleZ;
      if (frame % (60 * 18) === 60 * 13) holdAngles.push(angleZ);
      expect(Number.isFinite(angleZ)).toBe(true);
    }
    expect(maxStep).toBeLessThan(0.002);
    expect(new Set(holdAngles.map((value) => value.toFixed(4))).size).toBeGreaterThanOrEqual(3);
    expect(holdAngles).toHaveLength(21);
  });

  it('20 次轮换后在稳定 bank 内连续 restoreFrame 重放 20 次，结果与首次一致且 REST 不变', () => {
    const { skeleton, quat } = makeRig();
    skeleton.reset(NAMES);
    skeleton.captureFrame(NAMES); // mixer base：REST；每轮由真实 restoreFrame 撤销上帧叠加
    const layer = new LivelinessLayer(3);
    const q = { x: 0, y: 0, z: 0, w: 1 };
    const onlyBank = params({ asymmetry: 1, breathMix: 0, microMotion: 0 });
    // 20 次 bank 切换发生在 14s、28s…280s；再推进 6s，使第 20 个 bank 完全进入 hold。
    const setupFrames = Math.round((20 * 14 + 6) * 60);
    for (let frame = 0; frame < setupFrames; frame += 1) {
      layer.update(skeleton, onlyBank, 1 / 60, 1);
    }
    const restBases = NAMES.map((name) => ({ ...skeleton.baseOf(name)! }));
    let expected: BoneQuat[] = [];
    for (let replay = 0; replay < 20; replay += 1) {
      skeleton.restoreFrame(NAMES);
      layer.update(skeleton, onlyBank, 1 / 60, 1);
      const actual = NAMES.map((name) => {
        quat(name, q);
        return { ...q };
      });
      if (replay === 0) expected = actual;
      for (let index = 0; index < NAMES.length; index += 1) {
        const value = actual[index]!;
        const target = expected[index]!;
        const error = Math.max(
          Math.abs(value.x - target.x), Math.abs(value.y - target.y),
          Math.abs(value.z - target.z), Math.abs(Math.abs(value.w) - Math.abs(target.w)),
        );
        expect(error).toBeLessThan(1e-6);
        expect(skeleton.baseOf(NAMES[index]!)).toEqual(restBases[index]);
      }
    }
  });

  it('重心越界时不对称被衰减', () => {
    const run = (support: number) => {
      const { skeleton, angles } = makeRig();
      const layer = new LivelinessLayer();
      let sum = 0;
      for (let i = 0; i < 180; i += 1) {
        layer.update(skeleton, params({ asymmetry: 1 }), 1 / 60, support);
        sum += angles().reduce((a, b) => a + b, 0);
      }
      return sum;
    };
    expect(run(0)).toBeLessThan(run(1));
  });
});
