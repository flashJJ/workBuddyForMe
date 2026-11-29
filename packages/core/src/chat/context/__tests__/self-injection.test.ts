import { beforeEach, describe, expect, it } from 'vitest';
import {
  createAssistantRepository,
  createConversationRepository,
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

  function assemble(memoryEnabled: boolean, userQuery?: string) {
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
      ...(userQuery ? { userQuery } : {}),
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
    expect(blocks.operatorBlock).toBeNull();
  });

  it('v5.12 跨助手近况块随她一起注入', () => {
    const assistant = createAssistantRepository(db).list()[0]!;
    const conversation = createConversationRepository(db).create({
      assistantId: assistant.id,
      title: '学 Python',
    });
    createConversationRepository(db).touch(conversation.id, new Date().toISOString());
    db.prepare(
      `INSERT INTO messages(id, conversation_id, role, content, created_at)
       VALUES('m-overview', ?, 'user', '帮我把这周的会议整理一下。', ?)`,
    ).run(conversation.id, new Date().toISOString());

    const blocks = assemble(false);
    expect(blocks.operatorBlock).toContain('【操作者的近况】');
    expect(blocks.operatorBlock).toContain('学 Python');
    // 她在助手记忆关闭时依然能拿到全局近况
    expect(blocks.selfBlock).toContain('【她的自我】');
  });

  it('v5.12 命中旧对话时注入跨会话相关片段', () => {
    const assistant = createAssistantRepository(db).list()[0]!;
    const conversation = createConversationRepository(db).create({
      assistantId: assistant.id,
      title: '登录问题',
    });
    createConversationRepository(db).touch(conversation.id, new Date().toISOString());
    db.prepare(
      `INSERT INTO messages(id, conversation_id, role, content, created_at)
       VALUES('m-rel', ?, 'user', '登录报错是因为 token 过期，重新登录就好。', ?)`,
    ).run(conversation.id, new Date().toISOString());

    const blocks = assemble(true, '上次那个登录报错是怎么修的');
    expect(blocks.operatorSearchBlock).toContain('【你想起的片段】');
    expect(blocks.operatorSearchBlock).toContain('登录报错');
  });

  it('跨会话片段只引用用户侧原话，助手旧回答不进 system', () => {
    const assistant = createAssistantRepository(db).list()[0]!;
    const conversation = createConversationRepository(db).create({
      assistantId: assistant.id,
      title: '部署检查',
    });
    createConversationRepository(db).touch(conversation.id, new Date().toISOString());
    // 命中词只出现在助手侧：规则被反驳后，她自己的旧回答不能把关键词带回 system
    db.prepare(
      `INSERT INTO messages(id, conversation_id, role, content, created_at)
       VALUES('m-her-answer', ?, 'assistant', '部署前必须先跑数据库迁移，再备份，确认迁移成功后才能上线。', ?)`,
    ).run(conversation.id, new Date().toISOString());

    const blocks = assemble(true, '部署前要跑数据库迁移吗');
    expect(blocks.operatorSearchBlock).toBeNull();
  });
});
