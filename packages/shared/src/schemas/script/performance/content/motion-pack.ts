/**
 * v6.0 M0：VRMA 动作片段包（MotionClipPack）与许可字段。
 *
 * 与 v4.0 的程序化 `motion-pack`（pose/motion/behavior 数据）不同，
 * 这里承载整段 VRMA 表演片段；资源只允许放在 payload/ 下，许可必须是
 * CC0 或自建，避免把授权不明的 BVH/VRMA 打进安装包（见 02 §8）。
 */

import { z } from 'zod';
import { motionSegmentSchema } from '../../../media/motion-asset';

export const MOTION_CLIP_PACK_LICENSES = ['CC0-1.0', 'self'] as const;
export type MotionClipPackLicense = (typeof MOTION_CLIP_PACK_LICENSES)[number];

/** 单包最多 64 段；单段 2MB、整包 16MB（与资产预算门禁同口径） */
export const MOTION_CLIP_PACK_MAX_CLIPS = 64;
export const MOTION_CLIP_PACK_MAX_CLIP_BYTES = 2 * 1024 * 1024;
export const MOTION_CLIP_PACK_MAX_TOTAL_BYTES = 16 * 1024 * 1024;

const motionClipSchema = z.object({
  id: z.string().trim().min(1).max(80),
  file: z
    .string()
    .trim()
    .regex(/^payload\/[a-zA-Z0-9._/-]+\.vrma$/, 'file 必须是 payload/ 下的 .vrma'),
  segment: motionSegmentSchema.default('single'),
  /** 语义标签，供生成器按 greet / think / celebrate 等挑选 */
  tags: z.array(z.string().trim().min(1).max(24)).max(8).default([]),
  byteLength: z.number().int().min(1).max(MOTION_CLIP_PACK_MAX_CLIP_BYTES).optional(),
});

export const motionClipPackSchema = z
  .object({
    id: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .regex(/^[a-z0-9][a-z0-9._-]*$/, 'id 只能是小写字母/数字/点/横线/下划线'),
    version: z
      .string()
      .trim()
      .regex(/^\d+\.\d+\.\d+$/, 'version 必须是 x.y.z'),
    license: z.enum(MOTION_CLIP_PACK_LICENSES),
    clips: z.array(motionClipSchema).min(1).max(MOTION_CLIP_PACK_MAX_CLIPS),
  })
  .superRefine((pack, ctx) => {
    const ids = new Set<string>();
    const files = new Set<string>();
    let totalBytes = 0;
    pack.clips.forEach((clip, index) => {
      if (ids.has(clip.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['clips', index, 'id'],
          message: `动作 id 重复：${clip.id}`,
        });
      }
      if (files.has(clip.file)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['clips', index, 'file'],
          message: `动作文件重复：${clip.file}`,
        });
      }
      ids.add(clip.id);
      files.add(clip.file);
      totalBytes += clip.byteLength ?? 0;
    });
    if (totalBytes > MOTION_CLIP_PACK_MAX_TOTAL_BYTES) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['clips'],
        message: `动作包合计超过 ${MOTION_CLIP_PACK_MAX_TOTAL_BYTES} 字节`,
      });
    }
  });

export type MotionClip = z.infer<typeof motionClipSchema>;
export type MotionClipPack = z.infer<typeof motionClipPackSchema>;

/** 安装侧许可门禁：只接受 CC0 或自建 */
export function isAllowedMotionClipLicense(value: string): value is MotionClipPackLicense {
  return (MOTION_CLIP_PACK_LICENSES as readonly string[]).includes(value);
}
