import { z } from 'zod';
import { PET_PRESENCE_SENSITIVITIES, PET_PRIVACY_MODES } from '../../../pet/presence';
import {
  PET_ROAMING_PAUSE_POLICIES,
  PET_ROAMING_SCOPES,
} from '../../../pet/roaming/roaming-policy';
import {
  OBSERVATION_INTERVAL_DEFAULT_SEC,
  OBSERVATION_INTERVAL_MAX_SEC,
  OBSERVATION_INTERVAL_MIN_SEC,
} from '../spatial/observation-scene';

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
  /** v7.9：后台低频只读观察默认关闭；单次 user_once 不依赖此开关。 */
  petObservationEnabled: z.boolean().optional(),
  petObservationIntervalSec: z.number().int()
    .min(OBSERVATION_INTERVAL_MIN_SEC).max(OBSERVATION_INTERVAL_MAX_SEC).optional(),
  /** 截图与云端视觉分别授权，不随后台 UIA 开关自动开启。 */
  petObservationScreenshot: z.boolean().optional(),
  petCloudVision: z.boolean().optional(),
  /** v7.8：底部桌宠漫步（默认关闭；开启后仍受暂停矩阵约束） */
  petRoamingEnabled: z.boolean().optional(),
  /** 漫游范围（首版仅当前显示器底部安全通道） */
  petRoamingScope: z.enum(PET_ROAMING_SCOPES).optional(),
  /** 暂停策略（conservative=未识别全屏也暂停；standard=仅确认信号暂停） */
  petRoamingPausePolicy: z.enum(PET_ROAMING_PAUSE_POLICIES).optional(),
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
  petObservationEnabled: true,
  petObservationIntervalSec: true,
  petObservationScreenshot: true,
  petCloudVision: true,
  petRoamingEnabled: true,
  petRoamingScope: true,
  petRoamingPausePolicy: true,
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
  petObservationEnabled: false,
  petObservationIntervalSec: OBSERVATION_INTERVAL_DEFAULT_SEC,
  petObservationScreenshot: false,
  petCloudVision: false,
  petRoamingEnabled: false,
  petRoamingScope: 'current-display' as const,
  petRoamingPausePolicy: 'conservative' as const,
};
