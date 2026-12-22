/** VoiceRuntime 测试夹具（批次 17 从 voice-runtime.test.ts 外提，守 260 行预警） */
import { vi } from 'vitest';
import { DEFAULT_VOICE_SETTINGS } from '@wbfm/shared/schemas';
import type { DatabaseInstance, SettingsRepository } from '@wbfm/database';
import { VoiceRuntime } from '../voice-runtime';

export function makeRuntime(
  avatarModelId = 'mark',
  ttsModel: 'melo' | 'kokoro' = 'kokoro',
  db: DatabaseInstance = {} as DatabaseInstance,
) {
  const settings = {
    ...DEFAULT_VOICE_SETTINGS,
    avatarModelId,
    ttsModel,
    modelsDir: '/tmp/wbfm-voice-runtime-test',
  };
  const settingsRepo = {
    getJson: vi.fn(() => settings),
  } as unknown as SettingsRepository;
  const runtime = new VoiceRuntime(db, settingsRepo);
  return { runtime, settings };
}
