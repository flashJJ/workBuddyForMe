import type { Citation, Message } from '@wbfm/shared/types';

export function cite(ordinal: number, name: string): Citation {
  return {
    documentId: `doc-${ordinal}`,
    documentName: name,
    ordinal,
    snippet: `片段 ${ordinal}`,
    sourceUrl: null,
    pageNo: null,
    paragraphNo: null,
    charStart: undefined,
    charEnd: undefined,
    staticKind: 'chunk',
  };
}

export function messageWith(count: number): Message {
  return {
    id: 'm1',
    conversationId: 'c1',
    role: 'assistant',
    content: '正文',
    contentParts: [],
    status: 'completed',
    promptTokens: null,
    completionTokens: null,
    totalTokens: null,
    citations: Array.from({ length: count }, (_, i) => cite(i, `文档${i}.pdf`)),
    toolTrace: [],
    feedback: null,
    feedbackAt: null,
    errorCode: null,
    errorMessage: null,
    createdAt: '2025-01-01T00:00:00.000Z',
  };
}
