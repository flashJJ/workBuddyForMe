import { z } from 'zod';
import { BEAT_MAX_MS, idSchema } from './limits';

/** v6.12：单场最多客串（guest1/guest2 两个真实席位） */
export const SCENE_MAX_GUESTS = 2;

/** v6.14 M3：客串声线（角色卡 voice 或剧本内联覆盖） */
export interface GuestVoicePreference {
  /** Kokoro 说话人索引；缺省跟随模型绑定 */
  speakerSid?: number;
  /** 音色名（展示/排查用） */
  voice?: string;
}

/** v6.12：客串角色声明；cast 里用 `guest:<id>` 引用 */
export interface SceneGuest {
  /** 稳定 id（不含 guest: 前缀） */
  id: string;
  /** 形象 id（内置/已导入/内容包角色）；v6.13 起可省略，由 guests.json 角色卡补全 */
  model?: string;
  /** 台词气泡显示名；缺省用 id */
  name?: string;
  /** 入场时刻（毫秒，相对场景开始；缺省 0） */
  entranceAt?: number;
  /** 退场时刻（毫秒；缺省场景结束） */
  exitAt?: number;
  /** 入场缩放：从 from 渐入到 to（缺省 0.82 → 1） */
  scale?: { from?: number; to?: number; durationMs?: number };
  /** v6.14 M3：台词声线；缺省取角色卡 */
  voice?: GuestVoicePreference;
}

const guestVoiceSchema = z.object({
  speakerSid: z.number().int().min(0).max(200).optional(),
  voice: z.string().trim().max(32).optional(),
});

export const guestSchema = z.object({
  id: idSchema,
  /** v6.13：可省略，由 guests.json 角色卡补全；显式声明时以剧本为准 */
  model: idSchema.optional(),
  name: z.string().trim().min(1).max(40).optional(),
  entranceAt: z.number().int().min(0).max(BEAT_MAX_MS).optional(),
  exitAt: z.number().int().min(0).max(BEAT_MAX_MS).optional(),
  scale: z
    .object({
      from: z.number().min(0.6).max(1.8).optional(),
      to: z.number().min(0.6).max(1.8).optional(),
      durationMs: z.number().int().min(0).max(5000).optional(),
    })
    .optional(),
  voice: guestVoiceSchema.optional(),
});
