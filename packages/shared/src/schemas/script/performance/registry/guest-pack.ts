/**
 * v6.13 M1：客串角色卡内容包（`payload/guests.json`）。
 *
 * 角色卡提供模型、名字、默认尺寸与声线偏好；剧本仍可用 `Scene.guests`
 * 内联覆盖。model 必须能在形象注册表中找到（加载期校验）。
 */

import { z } from 'zod';

export const GUEST_PACK_MAX = 20;
export const GUEST_ID_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;

const guestScaleSchema = z.object({
  from: z.number().min(0.6).max(1.8).optional(),
  to: z.number().min(0.6).max(1.8).optional(),
  durationMs: z.number().int().min(0).max(5000).optional(),
});

const guestVoiceSchema = z.object({
  /** Kokoro 说话人索引；缺省跟随模型绑定 */
  speakerSid: z.number().int().min(0).max(200).optional(),
  /** 音色名（展示/排查用） */
  voice: z.string().trim().max(32).optional(),
});

export const guestCardSchema = z.object({
  /** 剧本里用 `guest:<id>` 引用 */
  id: z.string().trim().min(1).max(40).regex(GUEST_ID_PATTERN, '客串 id 仅允许小写字母/数字/点/下划线/中划线'),
  /** avatarModelId（vrm:builtin:* / vrm:<fileRef> / Live2D id） */
  model: z.string().trim().min(1).max(80),
  name: z.string().trim().min(1).max(40).optional(),
  scale: guestScaleSchema.optional(),
  voice: guestVoiceSchema.optional(),
});
export type GuestCard = z.infer<typeof guestCardSchema>;

export const guestPackPayloadSchema = z
  .object({
    name: z.string().trim().min(1).max(60),
    description: z.string().trim().max(200).default(''),
    guests: z
      .array(guestCardSchema)
      .min(1, '至少包含 1 个客串角色卡')
      .max(GUEST_PACK_MAX, `最多 ${GUEST_PACK_MAX} 个客串角色卡`),
  })
  .superRefine((value, ctx) => {
    const seen = new Set<string>();
    value.guests.forEach((guest, index) => {
      if (seen.has(guest.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['guests', index, 'id'],
          message: `客串 id 重复：${guest.id}`,
        });
      }
      seen.add(guest.id);
    });
  });
export type GuestPackPayload = z.infer<typeof guestPackPayloadSchema>;
