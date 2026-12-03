import { z } from 'zod';
import { PET_PRESENCE_SENSITIVITIES, PET_PRIVACY_MODES } from '../../../pet/presence';

/**
 * v5.6 桌宠陪伴/隐私/舒适设置（从 voice.ts 抽出，避免主 schema 继续膨胀）。
 * 全部 optional；required 与 defaults 由本文件统一提供，voice.ts 只做 spread。
 */
export const petVoiceSettingsShape = {
  /** 在场信号开关（默认关闭，显式开启后才采样） */
  petPresenceEnabled: z.boolean().optional(),
  /** 在场灵敏度（阈值档位） */
  petPresenceSensitivity: z.enum(PET_PRESENCE_SENSITIVITIES).optional(),
  /** v5.7 打字增强（实验，默认关闭；仅 presence 开启时生效） */
  petTypingEnabled: z.boolean().optional(),
  /** v6.8 工作态场景道具（桌/笔记本/纸张，默认开启；关闭后回落无桌伏案） */
  petScenePropsEnabled: z.boolean().optional(),
  /** 隐私模式（off=关闭；manual=手动保护；auto=自动检测预留） */
  petPrivacyMode: z.enum(PET_PRIVACY_MODES).optional(),
  /** 连续缩放（0.6–1.5）与不透明度（0.2–1） */
  petScale: z.number().min(0.6).max(1.5).optional(),
  petOpacity: z.number().min(0.2).max(1).optional(),
  /** 安静模式（隐藏气泡/字幕/主动说话，不隐藏角色） */
  petQuietMode: z.boolean().optional(),
} as const;

export const PET_VOICE_SETTINGS_REQUIRED = {
  petPresenceEnabled: true,
  petPresenceSensitivity: true,
  petTypingEnabled: true,
  petScenePropsEnabled: true,
  petPrivacyMode: true,
  petScale: true,
  petOpacity: true,
  petQuietMode: true,
} as const;

export const PET_VOICE_SETTINGS_DEFAULTS = {
  petPresenceEnabled: false,
  petPresenceSensitivity: 'balanced' as const,
  petTypingEnabled: false,
  petScenePropsEnabled: true,
  petPrivacyMode: 'off' as const,
  petScale: 1,
  petOpacity: 1,
  petQuietMode: false,
};
