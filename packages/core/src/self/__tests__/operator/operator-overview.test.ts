import { beforeEach, describe, expect, it } from 'vitest';
import {
  createAssistantRepository,
  createConversationRepository,
  createDatabase,
  createSettingsRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import { OPERATOR_OVERVIEW_MAX_CHARS } from '@wbfm/shared/constants';
import { createWebCipher } from '../../../secrets/cipher';
import type { ServiceDeps } from '../../../services/base/deps';
import { ensureSeedData } from '../../../services/base/seed';
import { createSettingsService } from '../../../services/settings/settings-service';
import { patchVoiceSettings } from '../../../voice/voice-settings';
import { ensureSelfProfile } from '../../self-profile';
import { buildOperatorOverview } from '../../operator';

const SELF_KEY = 'vrm:builtin:xuetuan';
const NOW = new Date('2026-11-28T12:00:00.000Z');

describe('v5.12 操作者近况：跨助手会话概况', () => {
  let db: DatabaseInstance;
  let deps: ServiceDeps;
  let conversations: ReturnType<typeof createConversationRepository>;
  let otherAssistantId: string;

  beforeEach(() => {
    db = createDatabase(':memory:');
    deps = { db, cipher: createWebCipher() };
    ensureSeedData(db);
    patchVoiceSettings(createSettingsRepository(db), { avatarModelId: SELF_KEY });
    ensureSelfProfile(deps, { selfKey: SELF_KEY });
    conversations = createConversationRepository(db);
    otherAssistantId = createAssistantRepository(db).create({
      id: 'a-other',
      name: '工作助理',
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
      isBuiltin: false,
      sortOrder: 99,
    }).id;
  });

  function seedConversation(
    assistantId: string,
    title: string,
    atIso: string,
    options: { summary?: string; userMessage?: string } = {},
  ): string {
    const conversation = conversations.create({ assistantId, title });
    conversations.touch(conversation.id, atIso);
    if (options.summary) conversations.updateSummary(conversation.id, options.summary, 4);
    if (options.userMessage) {
      db.prepare(
        `INSERT INTO messages(id, conversation_id, role, content, created_at)
         VALUES(?, ?, 'user', ?, ?)`,
      ).run(`m-${conversation.id}`, conversation.id, options.userMessage, atIso);
    }
    return conversation.id;
  }

  it('跨助手列出最近会话：摘要优先，标注助手名与相对时间', () => {
    const selfAssistantId = createAssistantRepository(db).list()[0]!.id;
    seedConversation(selfAssistantId, '学 Python', '2026-11-28T09:00:00.000Z', {
      summary: '【对话摘要】用户在学 Python，已过基础语法。',
    });
    seedConversation(otherAssistantId, '整理周报', '2026-11-27T09:00:00.000Z', {
      userMessage: '帮我把这周的会议整理一下，重点放在结论。',
    });

    const block = buildOperatorOverview(deps, { now: NOW })!;
    expect(block).toContain('【操作者的近况】');
    expect(block).toContain('学 Python');
    expect(block).toContain('用户在学 Python');
    expect(block).toContain('工作助理');
    expect(block).toContain('整理周报');
    expect(block).toContain('帮我把这周的会议整理一下');
  });

  it('排除当前会话，避免重复当前上下文', () => {
    const selfAssistantId = createAssistantRepository(db).list()[0]!.id;
    const current = seedConversation(selfAssistantId, '当前话题', '2026-11-28T11:00:00.000Z', {
      userMessage: '这句话不该出现在近况里',
    });
    seedConversation(otherAssistantId, '别的会话', '2026-11-28T10:00:00.000Z', {
      userMessage: '这条应该出现',
    });

    const block = buildOperatorOverview(deps, {
      now: NOW,
      conversationId: current,
    })!;
    expect(block).not.toContain('当前话题');
    expect(block).not.toContain('这句话不该出现');
    expect(block).toContain('别的会话');
  });

  it('列出近况条目（v7.13 上限 25 条），且整块不超过字符上限', () => {
    const selfAssistantId = createAssistantRepository(db).list()[0]!.id;
    for (let i = 0; i < 8; i += 1) {
      seedConversation(selfAssistantId, `会话${i}`, `2026-11-${20 + i}T09:00:00.000Z`, {
        userMessage: `第 ${i} 个会话的用户消息，内容长度适中用于测试裁剪。`,
      });
    }
    const block = buildOperatorOverview(deps, { now: NOW })!;
    const items = block.split('\n').filter((line) => line.startsWith('- '));
    expect(items).toHaveLength(8);
    expect(block.length).toBeLessThanOrEqual(OPERATOR_OVERVIEW_MAX_CHARS);
  });

  it('窗口外的旧会话与空内容会话不出现', () => {
    const selfAssistantId = createAssistantRepository(db).list()[0]!.id;
    seedConversation(selfAssistantId, '很久以前', '2026-09-01T09:00:00.000Z', {
      userMessage: '这条太旧了',
    });
    seedConversation(selfAssistantId, '空会话', '2026-11-28T08:00:00.000Z');

    expect(buildOperatorOverview(deps, { now: NOW })).toBeNull();
  });

  it('全局自我记忆关闭时不生成近况', () => {
    const selfAssistantId = createAssistantRepository(db).list()[0]!.id;
    seedConversation(selfAssistantId, '会话', '2026-11-28T09:00:00.000Z', {
      userMessage: '有内容',
    });
    createSettingsService(deps).update({ selfMemoryEnabled: false });
    expect(buildOperatorOverview(deps, { now: NOW })).toBeNull();
  });
});
