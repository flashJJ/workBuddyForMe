import { beforeEach, describe, expect, it } from 'vitest';
import {
  createAssistantRepository,
  createDatabase,
  createSettingsRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import { createWebCipher } from '../../../secrets/cipher';
import type { ServiceDeps } from '../../../services/base/deps';
import { ensureSeedData } from '../../../services/base/seed';
import { createSettingsService } from '../../../services/settings/settings-service';
import { patchVoiceSettings } from '../../../voice/voice-settings';
import { ensureSelfProfile } from '../../../self/self-profile';
import { assemblePromptBlocks } from '../assembly/prompt';

const SELF_KEY = 'vrm:builtin:xuetuan';

describe('v5.12 她与助手独立：自我块出场条件', () => {
  let db: DatabaseInstance;
  let deps: ServiceDeps;

  beforeEach(() => {
    db = createDatabase(':memory:');
    deps = { db, cipher: createWebCipher() };
    ensureSeedData(db);
    patchVoiceSettings(createSettingsRepository(db), { avatarModelId: SELF_KEY });
    ensureSelfProfile(deps, { selfKey: SELF_KEY });
  });

  function assemble(memoryEnabled: boolean) {
    const assistant = createAssistantRepository(db).update(
      createAssistantRepository(db).list()[0]!.id,
      { memoryEnabled },
    )!;
    return assemblePromptBlocks({
      deps,
      assistant,
      conversations: { listFacts: () => [] } as never,
      emotionState: null,
      recalledMemories: [],
      contextWindow: 8000,
      conversationId: 'c1',
      intent: { kind: 'follow_up', confidence: 0.9 } as never,
      relationshipEnabled: false,
    });
  }

  it('助手记忆关闭时，她的自我块仍然注入', () => {
    const blocks = assemble(false);
    expect(blocks.selfBlock).toContain('【她的自我】');
  });

  it('助手记忆开启时同样注入', () => {
    const blocks = assemble(true);
    expect(blocks.selfBlock).toContain('【她的自我】');
  });

  it('全局自我记忆关闭时，不注入', () => {
    createSettingsService(deps).update({ selfMemoryEnabled: false });
    const blocks = assemble(true);
    expect(blocks.selfBlock).toBeNull();
  });
});
