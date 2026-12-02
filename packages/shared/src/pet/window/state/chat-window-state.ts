/**
 * v6.5 M0：私聊窗状态 v2 契约（桌面 userData JSON，不进数据库/备份）。
 *
 * 只做纯解析与 v1 迁移；文件读写与工作区夹取仍在桌面主进程。
 */
import { z } from 'zod';

/** 当前写入版本；读取兼容 v1 */
export const PET_CHAT_WINDOW_STATE_VERSION = 2;

export const petChatWindowBoundsSchema = z
  .object({
    x: z.number().int(),
    y: z.number().int(),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
  })
  .strict();
export type PetChatWindowBounds = z.infer<typeof petChatWindowBoundsSchema>;

/** v6.5：加入置顶、窗口级静音与启动恢复 */
export const petChatWindowStateSchema = z
  .object({
    version: z.literal(PET_CHAT_WINDOW_STATE_VERSION),
    bounds: petChatWindowBoundsSchema,
    pinned: z.boolean(),
    muted: z.boolean(),
    openOnLaunch: z.boolean(),
  })
  .strict();
export type PetChatWindowState = z.infer<typeof petChatWindowStateSchema>;

/** v6.4 旧格式：只有 bounds 与 maximized；maximized 在本版丢弃 */
export const petChatWindowStateV1Schema = z
  .object({
    version: z.literal(1),
    bounds: petChatWindowBoundsSchema,
    maximized: z.boolean().optional(),
  })
  .strict();

/** v1 升级时的默认值：不置顶、不静音、不自动恢复 */
export const PET_CHAT_WINDOW_STATE_V1_DEFAULTS = {
  pinned: false,
  muted: false,
  openOnLaunch: false,
} as const;

/**
 * 读取磁盘状态：v2 原样返回；v1 补默认值升级；损坏/未知版本返回 null。
 * 返回 null 时调用方回落到默认位置，不阻断开窗。
 */
export function parsePetChatWindowState(raw: unknown): PetChatWindowState | null {
  const current = petChatWindowStateSchema.safeParse(raw);
  if (current.success) return current.data;

  const legacy = petChatWindowStateV1Schema.safeParse(raw);
  if (!legacy.success) return null;
  return {
    version: PET_CHAT_WINDOW_STATE_VERSION,
    bounds: legacy.data.bounds,
    ...PET_CHAT_WINDOW_STATE_V1_DEFAULTS,
  };
}
