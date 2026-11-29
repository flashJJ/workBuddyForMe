import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createDatabase,
  createEmotionStateRepository,
  createRelationshipMilestoneRepository,
  createSettingsRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher } from '@wbfm/core/secrets';
import { patchVoiceSettings } from '@wbfm/core/voice';
import { createDefaultEmotionState } from '@wbfm/shared/schemas';
import { __buildContainerForTest, __setContainerForTest } from '@/lib/server/container';
import { GET as getAvatars } from './route';

const CURRENT = 'vrm:builtin:xuetuan';
const OTHER = 'vrm:builtin:feibi';
const NOW = Date.UTC(2026, 10, 29, 8, 0, 0);

describe('/api/self/relationship/avatars（v5.16）', () => {
  let db: DatabaseInstance;
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = mkdtempSync(join(tmpdir(), 'wbfm-self-avatars-'));
    setDataRootForTest(tempRoot);
    db = createDatabase(':memory:');
    __buildContainerForTest(db, createWebCipher());
    patchVoiceSettings(createSettingsRepository(db), { avatarModelId: CURRENT });
  });

  afterEach(() => {
    __setContainerForTest(null);
    db.close();
    resetDataRootForTest();
  });

  it('返回各形象等级、里程碑数与当前标记', async () => {
    const states = createEmotionStateRepository(db);
    const current = createDefaultEmotionState(NOW);
    current.relation = { intimacy: 80, trust: 70 };
    current.relationship = { ...current.relationship, levelFloor: 2, highestLevelEver: 2 };
    states.upsert(CURRENT, current);
    const other = createDefaultEmotionState(NOW + 1000);
    other.relationship = { ...other.relationship, levelFloor: 1, highestLevelEver: 1 };
    states.upsert(OTHER, other);

    const milestones = createRelationshipMilestoneRepository(db);
    milestones.achieve({ selfKey: CURRENT, milestoneKey: 'day_1', achievedAt: '2026-10-01T00:00:00.000Z' });
    milestones.achieve({ selfKey: CURRENT, milestoneKey: 'day_30', achievedAt: '2026-10-30T00:00:00.000Z' });
    milestones.achieve({ selfKey: OTHER, milestoneKey: 'day_1', achievedAt: '2026-11-01T00:00:00.000Z' });

    const response = await getAvatars(new Request('http://x/api/self/relationship/avatars'));
    const body = (await response.json()) as {
      data: {
        currentSelfKey: string;
        avatars: Array<{
          selfKey: string;
          current: boolean;
          level: number;
          milestones: number;
        }>;
      };
    };

    expect(body.data.currentSelfKey).toBe(CURRENT);
    expect(body.data.avatars[0]).toMatchObject({
      selfKey: CURRENT,
      current: true,
      level: 3,
      milestones: 2,
    });
    expect(body.data.avatars[1]).toMatchObject({
      selfKey: OTHER,
      current: false,
      level: 1,
      milestones: 1,
    });
  });

  it('当前形象无状态行时返回默认行，避免面板空白', async () => {
    const response = await getAvatars(new Request('http://x/api/self/relationship/avatars'));
    const body = (await response.json()) as {
      data: { avatars: Array<{ selfKey: string; current: boolean; level: number }> };
    };
    expect(body.data.avatars).toHaveLength(1);
    expect(body.data.avatars[0]).toMatchObject({ selfKey: CURRENT, current: true, level: 0 });
  });
});
