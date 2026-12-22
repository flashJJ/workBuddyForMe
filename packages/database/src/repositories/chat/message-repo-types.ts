import type { Citation, ContentPart, ToolTraceEntry } from '@wbfm/shared/types';
import type { MessageRole, MessageStatus } from '@wbfm/shared/constants';

export interface MessageAddFields {
  conversationId: string;
  role: MessageRole;
  content: string;
  status: MessageStatus;
  citations?: Citation[];
  toolTrace?: ToolTraceEntry[];
  /** v0.3：多模态片段（仅 user 消息可能携带图片） */
  contentParts?: ContentPart[];
}

export interface MessageUsage {
  promptTokens: number | null;
  completionTokens: number | null;
  totalTokens: number | null;
}

/** 解析 messages.content_parts 列的 JSON（容错：非法/非数组按空数组） */
export function parseStoredContentParts(raw: string): ContentPart[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as ContentPart[]) : [];
  } catch {
    return [];
  }
}
