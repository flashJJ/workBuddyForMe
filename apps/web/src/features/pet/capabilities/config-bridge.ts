/**
 * 真机修复：桌宠自身配置读写桥（对话内 pet_comfort / pet_config 使用）。
 *
 * 写入语音/桌宠设置域并返回白名单快照；缩放/透明度/安静模式变化时立刻经桌面控制通道
 * 同步给桌面端（窗口尺寸即时变化），其余字段由桌宠窗轮询设置兜底生效。
 */
import { createSettingsRepository, type DatabaseInstance } from '@wbfm/database';
import { patchVoiceSettings, readVoiceSettings } from '@wbfm/core/voice';
import type { PetToolConfigBridge, PetToolConfigSnapshot } from '@wbfm/core/tools';

export interface PetComfortChannelPayload {
  scale: number;
  opacity: number;
  quiet: boolean;
}

export function createPetConfigBridge(
  db: DatabaseInstance,
  applyComfort?: (comfort: PetComfortChannelPayload) => Promise<void>,
): PetToolConfigBridge {
  const repo = createSettingsRepository(db);
  const snapshot = (): PetToolConfigSnapshot => {
    const v = readVoiceSettings(repo);
    return {
      petSize: v.petSize,
      petScale: v.petScale,
      petOpacity: v.petOpacity,
      petQuietMode: v.petQuietMode,
      petClickThrough: v.petClickThrough,
      petPresenceEnabled: v.petPresenceEnabled,
      petPresenceSensitivity: v.petPresenceSensitivity,
      petTypingEnabled: v.petTypingEnabled,
      petScenePropsEnabled: v.petScenePropsEnabled,
      petPrivacyMode: v.petPrivacyMode,
      petRoamingEnabled: v.petRoamingEnabled,
      petRoamingPausePolicy: v.petRoamingPausePolicy,
      proactiveEnabled: v.proactiveEnabled,
      proactiveIdleSeconds: v.proactiveIdleSeconds,
    };
  };
  return {
    read: snapshot,
    async update(patch) {
      const next = patchVoiceSettings(repo, patch as never);
      const comfortTouched =
        patch.petScale !== undefined || patch.petOpacity !== undefined || patch.petQuietMode !== undefined;
      if (comfortTouched && applyComfort) {
        try {
          await applyComfort({ scale: next.petScale, opacity: next.petOpacity, quiet: next.petQuietMode });
        } catch {
          /* 桌宠窗未打开或通道暂不可用时忽略；持久化设置仍会在宠窗下次轮询/重开时生效 */
        }
      }
      return snapshot();
    },
  };
}
