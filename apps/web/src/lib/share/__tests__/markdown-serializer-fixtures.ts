import type { ConversationSnapshot } from '@wbfm/core/share';

export function baseSnapshot(overrides: Partial<ConversationSnapshot> = {}): ConversationSnapshot {
  return {
    conversationId: 'c1',
    title: '技术方案讨论',
    assistantName: '通用助手',
    exportedAt: '2025-06-01T08:30:00.000Z',
    appVersion: '0.4.0',
    messages: [],
    ...overrides,
  };
}
