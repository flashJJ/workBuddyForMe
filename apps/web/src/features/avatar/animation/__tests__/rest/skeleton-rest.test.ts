import { describe, expect, it } from 'vitest';
import type { BoneQuat } from '../../contracts';
import { Skeleton, type SkeletonBone } from '../../skeleton';

function bone(name: string, initial: BoneQuat = { x: 0, y: 0, z: 0, w: 1 }) {
  let current = { ...initial };
  const handle: SkeletonBone = {
    name,
    read(out) {
      out.x = current.x; out.y = current.y; out.z = current.z; out.w = current.w;
      return out;
    },
    write(value) { current = { ...value }; },
  };
  return { handle, set(value: BoneQuat) { current = { ...value }; } };
}

describe('Skeleton REST 摘要', () => {
  it('hash 仅由 REST 决定；写姿态/重复 capture 不改摘要，rebuild 才更新', () => {
    const hips = bone('hips');
    const head = bone('head');
    const skeleton = new Skeleton([hips.handle, head.handle]);
    expect(skeleton.restDigest()).toEqual({ bones: 0, hash: '811c9dc5' });
    expect(skeleton.capture()).toBe(true);
    const base = skeleton.restDigest();
    expect(base.bones).toBe(2);
    expect(base.hash).toMatch(/^[0-9a-f]{8}$/);
    head.set({ x: 0, y: 0, z: 0.383, w: 0.924 });
    expect(skeleton.restDigest()).toEqual(base);
    expect(skeleton.restDrift()).toBeGreaterThan(0.7);
    expect(skeleton.capture()).toBe(false);
    expect(skeleton.restDigest()).toEqual(base);
    head.set({ x: 0, y: 0, z: 0.2, w: 0.98 });
    skeleton.capture(undefined, { rebuild: true });
    expect(skeleton.restDigest()).not.toEqual(base);
    expect(skeleton.restDigest().bones).toBe(2);
  });
});
