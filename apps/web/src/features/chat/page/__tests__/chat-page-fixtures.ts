import type { Conversation, Message } from '@wbfm/shared/types';

export const SOURCE_MESSAGE: Message = {
  id: 'm9',
  conversationId: 'c1',
  role: 'assistant',
  content: '这条回答来自记忆溯源深链',
  status: 'completed',
  promptTokens: null,
  completionTokens: null,
  totalTokens: null,
  citations: [],
  toolTrace: [],
  contentParts: [],
  feedback: null,
  feedbackAt: null,
  errorCode: null,
  errorMessage: null,
  createdAt: '2025-01-02T00:00:00.000Z',
};

export const encoder = new TextEncoder();

export const COMPACTED_CONVERSATION: Conversation = {
  id: 'c1',
  assistantId: 'a1',
  title: '长对话',
  summary: '用户偏好中文回复；正在筹备周末露营。',
  summaryTurns: 6,
  modelId: null,
  lastMessageAt: '2025-01-02T00:00:00.000Z',
  createdAt: '2025-01-01T00:00:00.000Z',
  updatedAt: '2025-01-02T00:00:00.000Z',
};
