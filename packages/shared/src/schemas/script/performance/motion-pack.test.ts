import { describe, expect, it } from 'vitest';
import {
  MOTION_CLIP_PACK_MAX_CLIP_BYTES,
  isAllowedMotionClipLicense,
  motionClipPackSchema,
} from './motion-pack';

const VALID = {
  id: 'motion.ranka-greet',
  version: '1.0.0',
  license: 'CC0-1.0',
  clips: [
    { id: 'greet.wave', file: 'payload/greet-wave.vrma', tags: ['greet'] },
    {
      id: 'greet.bow',
      file: 'payload/greet-bow.vrma',
      segment: 'a_start',
      byteLength: 1024,
    },
  ],
} as const;

describe('motionClipPackSchema（v6.0 动作片段包）', () => {
  it('合法清单应用缺省值', () => {
    const pack = motionClipPackSchema.parse(VALID);
    expect(pack.license).toBe('CC0-1.0');
    expect(pack.clips[0]?.segment).toBe('single');
    expect(pack.clips[0]?.tags).toEqual(['greet']);
    expect(pack.clips[1]?.tags).toEqual([]);
  });

  it('非法 license / 版本 / 资源路径被拒绝', () => {
    expect(motionClipPackSchema.safeParse({ ...VALID, license: 'MIT' }).success).toBe(false);
    expect(motionClipPackSchema.safeParse({ ...VALID, license: 'CC-BY-4.0' }).success).toBe(false);
    expect(motionClipPackSchema.safeParse({ ...VALID, version: 'v1' }).success).toBe(false);
    expect(
      motionClipPackSchema.safeParse({
        ...VALID,
        clips: [{ id: 'x', file: 'greet.vrma' }],
      }).success,
    ).toBe(false);
  });

  it('重复 id / 重复文件被拒绝并给出路径', () => {
    const duplicate = motionClipPackSchema.safeParse({
      ...VALID,
      clips: [VALID.clips[0], { ...VALID.clips[1], id: 'greet.wave' }],
    });
    expect(duplicate.success).toBe(false);
    if (!duplicate.success) {
      expect(duplicate.error.issues[0]?.path).toEqual(['clips', 1, 'id']);
    }

    const sameFile = motionClipPackSchema.safeParse({
      ...VALID,
      clips: [VALID.clips[0], { ...VALID.clips[1], file: VALID.clips[0].file }],
    });
    expect(sameFile.success).toBe(false);
  });

  it('单段与整包体积受预算约束', () => {
    expect(
      motionClipPackSchema.safeParse({
        ...VALID,
        clips: [
          {
            id: 'big',
            file: 'payload/big.vrma',
            byteLength: MOTION_CLIP_PACK_MAX_CLIP_BYTES + 1,
          },
        ],
      }).success,
    ).toBe(false);

    const oversized = motionClipPackSchema.safeParse({
      ...VALID,
      clips: Array.from({ length: 9 }, (_, index) => ({
        id: `clip.${index}`,
        file: `payload/clip-${index}.vrma`,
        byteLength: 2 * 1024 * 1024,
      })),
    });
    expect(oversized.success).toBe(false);
  });

  it('许可白名单只接受 CC0 与自建', () => {
    expect(isAllowedMotionClipLicense('CC0-1.0')).toBe(true);
    expect(isAllowedMotionClipLicense('self')).toBe(true);
    expect(isAllowedMotionClipLicense('CC-BY-4.0')).toBe(false);
  });
});
