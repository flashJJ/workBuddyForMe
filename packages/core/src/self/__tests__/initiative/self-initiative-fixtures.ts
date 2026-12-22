/** 心愿主动发起测试夹具（从 self-initiative.test.ts 外提，守 260 行预警） */
import { createDatabase, createAssistantRepository, createSelfRepository, createSettingsRepository } from '@wbfm/database';
import type { DatabaseInstance } from '@wbfm/database';
import { createWebCipher } from '../../../secrets/cipher';
import type { ServiceDeps } from '../../../services/base/deps';
import { ensureSeedData } from '../../../services/base/seed';
import { createSettingsService } from '../../../services/settings/settings-service';
import { patchVoiceSettings } from '../../../voice/voice-settings';
import { ensureSelfProfile } from '../../self-profile';

export const KEY = 'vrm:builtin:xuetuan';
export const NOW = new Date('2026-11-28T12:00:00.000Z');
export const MINUTE = 60 * 1000;
export const HOUR = 60 * MINUTE;

export interface SelfInitiativeHarness {
  db: DatabaseInstance;
  deps: ServiceDeps;
  repo: ReturnType<typeof createSelfRepository>;
  enable: () => void;
  recordEvent: (action: 'initiative.send' | 'initiative.ignored', at: Date) => void;
}

export function createSelfInitiativeHarness(): SelfInitiativeHarness {
  const db = createDatabase(':memory:');
  const deps: ServiceDeps = { db, cipher: createWebCipher() };
  const repo = createSelfRepository(db);
  ensureSeedData(db);
  ensureSelfProfile(deps, { selfKey: KEY });
  const assistantId = createAssistantRepository(db).list()[0]!.id;
  db.prepare(
    `INSERT INTO conversations(id, assistant_id, created_at, updated_at)
     VALUES('c1', ?, 't', 't')`,
  ).run(assistantId);
  const enable = (): void => {
    createSettingsService(deps).update({
      selfInitiativeEnabled: true,
      selfInitiativeDailyLimit: 3,
      selfInitiativeMinGapMinutes: 180,
    });
    patchVoiceSettings(createSettingsRepository(db), { proactiveEnabled: true });
    repo.desires.add({
      selfKey: KEY,
      kind: 'care',
      content: '我想问他昨晚睡够没有。',
      intensity: 0.8,
      source: 'extract',
      expiresAt: new Date(NOW.getTime() + 7 * 24 * HOUR).toISOString(),
    });
  };
  const recordEvent = (action: 'initiative.send' | 'initiative.ignored', at: Date): void => {
    repo.events.record({
      selfKey: KEY,
      actor: 'system',
      action,
      targetKind: 'desire',
      targetId: '1',
      summary: '测试',
      createdAt: at.toISOString(),
    });
  };
  return { db, deps, repo, enable, recordEvent };
}
