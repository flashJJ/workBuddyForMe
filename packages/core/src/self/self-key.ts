import { createSettingsRepository } from '@wbfm/database';
import type { ServiceDeps } from '../services/base/deps';
import { readVoiceSettings } from '../voice/voice-settings';

/**
 * v5.8：自我归属键——直接使用当前形象 id（D3：换形象即另一个「她」）。
 * 与设置页展示的形象解析保持同源，不做额外映射。
 */
export function resolveSelfKey(deps: ServiceDeps): string {
  return readVoiceSettings(createSettingsRepository(deps.db)).avatarModelId;
}
