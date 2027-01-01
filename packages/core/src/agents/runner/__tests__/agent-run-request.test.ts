import { describe, expect, it } from 'vitest';
import {
  createAgentRunRepository,
  createDatabase,
  createMessageRepository,
} from '@wbfm/database';
import { ApiError } from '@wbfm/shared/errors';
import { createWebCipher } from '../../../secrets/cipher';
import { createAssistantsService } from '../../../services/assistant/assistant-service';
import { createConversationService } from '../../../services/assistant/conversation-service';
import type { ServiceDeps } from '../../../services/base/deps';
import { createAgentRunRequest, listAgentRuns } from '../service/agent-run-request';

function setup() {
  const db = createDatabase(':memory:');
  const deps: ServiceDeps = { db, cipher: createWebCipher() };
  const assistants = createAssistantsService(deps);
  const conversations = createConversationService(deps);
  const assistantId = assistants.list()[0]!.id;
  return { db, deps, assistants, conversations, assistantId };
}

function expectApiError(run: () => unknown, code: string): void {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe(code);
    return;
  }
  throw new Error(`期望抛出 ${code}`);
}

describe('ARC-04 协作发起服务（自路由下沉）', () => {
  it('建行并落用户消息；紧邻重复目标不重复落库；列表按会话过滤', () => {
    const { db, deps, assistants, conversations, assistantId } = setup();
    try {
      const conv = conversations.create(assistantId, '协作会话');
      const input = { assistantId, conversationId: conv.id, goal: '调研 X' };
      const first = createAgentRunRequest({ deps, conversations, assistants }, input);
      expect(first.status).toBe('running');
      expect(first.conversationId).toBe(conv.id);
      const messages = createMessageRepository(db);
      expect(messages.listByConversation(conv.id).filter((m) => m.role === 'user')).toHaveLength(1);

      const second = createAgentRunRequest({ deps, conversations, assistants }, input);
      expect(second.id).not.toBe(first.id);
      expect(messages.listByConversation(conv.id).filter((m) => m.role === 'user')).toHaveLength(1);

      expect(listAgentRuns(db, { conversationId: conv.id })).toHaveLength(2);
      expect(listAgentRuns(db, { conversationId: 'other' })).toHaveLength(0);
      expect(listAgentRuns(db)).toHaveLength(2);
      expect(createAgentRunRepository(db).list()).toHaveLength(2);
    } finally {
      db.close();
    }
  });

  it('助手与会话不匹配 → VALIDATION_ERROR；助手/会话不存在 → NOT_FOUND 且不落消息', () => {
    const { db, deps, assistants, conversations, assistantId } = setup();
    try {
      const conv = conversations.create(assistantId, '协作会话');
      expectApiError(
        () =>
          createAgentRunRequest(
            { deps, conversations, assistants },
            { assistantId: 'assistant-other', conversationId: conv.id, goal: '错配' },
          ),
        'VALIDATION_ERROR',
      );
      expectApiError(
        () => createAgentRunRequest({ deps, conversations, assistants }, { assistantId: 'ghost', goal: 'G' }),
        'NOT_FOUND',
      );
      expectApiError(
        () =>
          createAgentRunRequest(
            { deps, conversations, assistants },
            { assistantId, conversationId: 'ghost-conv', goal: 'G' },
          ),
        'NOT_FOUND',
      );
      expect(createMessageRepository(db).listByConversation(conv.id)).toHaveLength(0);
    } finally {
      db.close();
    }
  });
});
