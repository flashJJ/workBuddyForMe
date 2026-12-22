/** 自我时间自测夹具：内存库/依赖与种子助手（从 selftest-temporal.test.ts 外提） */
import {
  createAssistantRepository,
  createDatabase,
  createSelfRepository,
  createSettingsRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import { createWebCipher } from '../../../secrets/cipher';
import type { ServiceDeps } from '../../../services/base/deps';
import { ensureSeedData } from '../../../services/base/seed';
import { createSettingsService } from '../../../services/settings/settings-service';
import { patchVoiceSettings } from '../../../voice/voice-settings';
import { ensureSelfProfile } from '../../self-profile';

export const SELFTEST_KEY = 'vrm:builtin:xuetuan';
export const SELFTEST_NOW = new Date(2026, 10, 28, 12, 0, 0);

export interface TemporalSelfHarness {
  db: DatabaseInstance;
  deps: ServiceDeps;
  repo: ReturnType<typeof createSelfRepository>;
  enable: (now?: Date) => void;
}

export function createTemporalSelfHarness(): TemporalSelfHarness {
  const db = createDatabase(':memory:');
  const deps: ServiceDeps = { db, cipher: createWebCipher() };
  const repo = createSelfRepository(db);
  ensureSeedData(db);
  ensureSelfProfile(deps, { selfKey: SELFTEST_KEY });
  const enable = (now = SELFTEST_NOW): void => {
    createSettingsService(deps).update({
      selfInitiativeEnabled: true,
      selfInitiativeDailyLimit: 3,
      selfInitiativeMinGapMinutes: 180,
    });
    patchVoiceSettings(createSettingsRepository(db), { proactiveEnabled: true });
    repo.desires.add({
      selfKey: SELFTEST_KEY,
      kind: 'care',
      content: '我想问他昨晚睡够没有。',
      intensity: 0.8,
      source: 'extract',
      expiresAt: new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    });
  };
  return { db, deps, repo, enable };
}

/** 创建第二个助理，供跨助手视野/回应归属场景复用 */
export function seedOtherAssistant(
  db: DatabaseInstance,
  input: { id: string; name: string; memoryEnabled?: boolean },
) {
  return createAssistantRepository(db).create({
    id: input.id,
    name: input.name,
    emoji: null,
    color: null,
    systemPrompt: '',
    temperature: 0.7,
    topP: 1,
    maxTokens: null,
    modelId: null,
    knowledgeBaseIds: [],
    enabledTools: [],
    retrieveAlways: false,
    ...(input.memoryEnabled === undefined ? {} : { memoryEnabled: input.memoryEnabled }),
    isBuiltin: false,
    sortOrder: 99,
  });
}
