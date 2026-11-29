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
import { ensureSelfProfile } from '../../self-profile';
import { buildOperatorSearchBlock, searchOperatorSnippets } from '../../operator';

const SELF_KEY = 'vrm:builtin:xuetuan';
const NOW = new Date('2026-11-29T12:00:00.000Z');

describe('v5.12 按需细看：跨会话片段检索', () => {
  let db: DatabaseInstance;
  let deps: ServiceDeps;
  let conversations: ReturnType<typeof createConversationRepository>;
  let assistantId: string;

  beforeEach(() => {
    db = createDatabase(':memory:');
    deps = { db, cipher: createWebCipher() };
    ensureSeedData(db);
    patchVoiceSettings(createSettingsRepository(db), { avatarModelId: SELF_KEY });
    ensureSelfProfile(deps, { selfKey: SELF_KEY });
    conversations = createConversationRepository(db);
    assistantId = createAssistantRepository(db).list()[0]!.id;
  });

  function seedConversation(title: string, messages: string[]): string {
    const conversation = conversations.create({ assistantId, title });
    conversations.touch(conversation.id, NOW.toISOString());
    messages.forEach((content, index) => {
      db.prepare(
        `INSERT INTO messages(id, conversation_id, role, content, created_at)
         VALUES(?, ?, ?, ?, ?)`,
      ).run(
        `m-${conversation.id}-${index}`,
        conversation.id,
        index % 2 === 0 ? 'user' : 'assistant',
        content,
        new Date(NOW.getTime() - (index + 1) * 60_000).toISOString(),
      );
    });
    return conversation.id;
  }

  it('命中旧对话：返回包含关键词的片段与来源', () => {
    const conversationId = seedConversation('登录问题', [
      '上次那个登录报错是怎么修的？',
      '是因为 token 过期，重新登录就好了。',
    ]);
    seedConversation('闲聊', ['今天天气不错，出去走走。']);

    const snippets = searchOperatorSnippets(deps, {
      query: '登录报错那个问题后来怎么解决的',
      now: NOW,
      conversationId: 'current',
    });
    expect(snippets.length).toBeGreaterThan(0);
    expect(snippets[0]!.content).toContain('登录报错');
    expect(snippets[0]!.title).toBe('登录问题');
    // v5.20：带命中消息 id，供前端精确高亮
    expect(snippets[0]!.messageId).toBe(`m-${conversationId}-0`);
  });

  it('无命中或查询太短：返回空，不注入', () => {
    seedConversation('闲聊', ['今天天气不错。']);
    expect(
      searchOperatorSnippets(deps, { query: '量子纠缠', now: NOW, conversationId: 'current' }),
    ).toEqual([]);
    expect(
      searchOperatorSnippets(deps, { query: '好', now: NOW, conversationId: 'current' }),
    ).toEqual([]);
  });

  it('每个会话最多一条，且排除当前会话', () => {
    const current = seedConversation('当前', [
      '登录报错是因为 token 过期，重新登录就好。',
      '登录报错也可能是网络问题。',
    ]);
    seedConversation('旧会话', [
      '登录报错是因为 token 过期，重新登录就好。',
      '另一个登录报错也这样处理。',
    ]);

    const snippets = searchOperatorSnippets(deps, {
      query: '登录报错怎么修',
      now: NOW,
      conversationId: current,
    });
    expect(snippets).toHaveLength(1);
    expect(snippets[0]!.title).toBe('旧会话');
  });

  it('只召回用户侧原话：助手旧回答不参与检索', () => {
    seedConversation('旧回答', [
      '那个部署问题先放一放。',
      '部署前必须先跑数据库迁移，再备份，确认迁移成功后才能上线。',
    ]);

    // 命中关键词只出现在助手消息里：不召回，避免已反驳的规则经由旧回答回流 system
    const snippets = searchOperatorSnippets(deps, {
      query: '部署前要先跑数据库迁移吗',
      now: NOW,
      conversationId: 'current',
    });
    expect(snippets).toEqual([]);
  });

  it('渲染【你想起的片段】块；关闭开关时不检索', () => {
    seedConversation('登录问题', ['登录报错是因为 token 过期，重新登录就好。']);
    const block = buildOperatorSearchBlock(deps, {
      query: '登录报错怎么修',
      now: NOW,
      conversationId: 'current',
    })!;
    expect(block).toContain('【你想起的片段】');
    expect(block).toContain('登录问题');

    createSettingsService(deps).update({ selfMemoryEnabled: false });
    expect(
      buildOperatorSearchBlock(deps, {
        query: '登录报错怎么修',
        now: NOW,
        conversationId: 'current',
      }),
    ).toBeNull();
  });

  it('v5.14：超过扫描上限的旧消息由 FTS 召回', () => {
    const contents = ['登录报错是因为 token 过期，重新登录就好。'];
    for (let i = 1; i < 650; i += 1) contents.push('今天天气不错，出去走走。');
    seedConversation('旧登录', contents);

    const snippets = searchOperatorSnippets(deps, {
      query: '登录报错怎么修',
      now: NOW,
      conversationId: 'current',
    });
    expect(snippets[0]?.title).toBe('旧登录');
    expect(snippets[0]?.content).toContain('登录报错');
  });

  it('v5.14：FTS 表缺失时回退 2-gram 扫描', () => {
    db.exec('DROP TRIGGER IF EXISTS messages_fts_ai');
    db.exec('DROP TRIGGER IF EXISTS messages_fts_au');
    db.exec('DROP TRIGGER IF EXISTS messages_fts_ad');
    db.exec('DROP TABLE IF EXISTS messages_fts');
    seedConversation('登录问题', ['登录报错是因为 token 过期，重新登录就好。']);

    const snippets = searchOperatorSnippets(deps, {
      query: '登录报错怎么修',
      now: NOW,
      conversationId: 'current',
    });
    expect(snippets[0]?.title).toBe('登录问题');
  });

  it('查询与原文标点不同也能命中（FTS 与扫描取并集）', () => {
    seedConversation('标点差异', ['登录，报错是因为 token 过期。']);

    const snippets = searchOperatorSnippets(deps, {
      query: '登录报错怎么修',
      now: NOW,
      conversationId: 'current',
    });
    expect(snippets[0]?.content).toContain('登录，报错');
  });

  it('FTS 候选被单个长会话占满时，扫描仍补回其他会话', () => {
    seedConversation(
      '长会话',
      Array.from({ length: 120 }, () => '部署失败要回滚'),
    );
    seedConversation('短会话', ['部署失败后我先回滚了服务。']);

    const snippets = searchOperatorSnippets(deps, {
      query: '部署失败要回滚',
      now: NOW,
      conversationId: 'current',
    });
    expect(snippets.map((item) => item.title)).toContain('短会话');
  });

  it('分轮 FTS 召回能翻出被长会话挤出候选、又超出扫描窗口的旧会话', () => {
    const target = conversations.create({ assistantId, title: '旧目标' });
    conversations.touch(target.id, new Date(NOW.getTime() - 30 * 86_400_000).toISOString());
    db.prepare(
      `INSERT INTO messages(id, conversation_id, role, content, created_at)
       VALUES(?, ?, 'user', ?, ?)`,
    ).run(
      'm-target',
      target.id,
      '部署失败要回滚，这是一条很旧的记录',
      new Date(NOW.getTime() - 30 * 86_400_000).toISOString(),
    );

    const long = conversations.create({ assistantId, title: '长会话' });
    for (let index = 0; index < 120; index += 1) {
      db.prepare(
        `INSERT INTO messages(id, conversation_id, role, content, created_at)
         VALUES(?, ?, 'user', '部署失败要回滚', ?)`,
      ).run(
        `m-long-${index}`,
        long.id,
        new Date(NOW.getTime() - 20 * 86_400_000 + index * 1000).toISOString(),
      );
    }

    const filler = conversations.create({ assistantId, title: '近期填充' });
    for (let index = 0; index < 601; index += 1) {
      db.prepare(
        `INSERT INTO messages(id, conversation_id, role, content, created_at)
         VALUES(?, ?, 'user', '日常闲聊填充消息', ?)`,
      ).run(
        `m-filler-${index}`,
        filler.id,
        new Date(NOW.getTime() - 86_400_000 + index * 1000).toISOString(),
      );
    }

    const snippets = searchOperatorSnippets(deps, {
      query: '部署失败要回滚',
      now: NOW,
      conversationId: 'current',
    });
    // 扫描只覆盖最近 600 条（全是填充），旧目标只能靠 FTS 第二轮召回
    expect(snippets.map((item) => item.title)).toContain('旧目标');
  });
});
