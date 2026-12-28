import { randomUUID } from 'node:crypto';
import { ApiError } from '@wbfm/shared/errors';
import { type Citation, type MemoryNotice } from '@wbfm/shared/types';
import type { EmotionSignal } from '@wbfm/shared/schemas';
import type { SsePayloadMap, TokenUsage } from '@wbfm/shared/api';
import { ProviderError, isContextOverflowError, type ChatMessage, type ToolCall } from '@wbfm/ai';
import { parseToolArgs } from '../../tools/tool-executor';
import type { ToolResult } from '../../tools/types';
import { beginRunControlScope } from '../../services/action-tickets/run-scope';
import type { DesktopRunControlRegistry } from '../../services/action-tickets/run-control';

export const ROUND_LIMIT_FALLBACK =
  '（工具调用已达轮数上限，未能形成回答，请换个问法再试一次。）';

/** RAG trace 输出的摘要片段上限 */
export const RAG_SNIPPET_LIMIT = 160;

/** v4.18：供应商错误对用户只暴露统一文案，原始报文仅留日志 */
function providerFailureMessage(error: ProviderError): string {
  if (error.code === 'PROVIDER_TIMEOUT') return '模型响应超时，请重试或换备用模型';
  if (error.code === 'UNSUPPORTED_PROVIDER') return '当前供应商协议暂不支持';
  if (error.status === 401 || error.status === 403) return '供应商鉴权失败，请检查密钥';
  if (error.status === 429) return '供应商限流，请稍后重试或换备用模型';
  if (isContextOverflowError(error)) return '上下文超出模型窗口，请压缩历史或换更大窗口的模型';
  if (error.status && error.status >= 500) return '供应商服务异常，请稍后重试或换备用模型';
  return '模型调用失败，请重试或换备用模型';
}

export function normalizeFailure(error: unknown): { code: string; message: string } {
  if (error instanceof ApiError) return { code: error.code, message: error.message };
  if (error instanceof ProviderError) {
    return { code: error.code, message: providerFailureMessage(error) };
  }
  return { code: 'INTERNAL_ERROR', message: '对话生成失败，请稍后重试' };
}

/** v4.8：done 帧统一构造（记忆提示去重截断，情绪段可选） */
export function buildDoneData(input: {
  content: string;
  usage: TokenUsage | null;
  emotion?: EmotionSignal;
  notices?: MemoryNotice[];
}): SsePayloadMap['done'] {
  const notices = input.notices?.slice(0, 3) ?? [];
  return {
    content: input.content,
    usage: input.usage,
    ...(input.emotion ? { emotion: input.emotion } : {}),
    ...(notices.length > 0 ? { memoryNotices: notices } : {}),
  };
}

/** v2.27：引用去重键——文档/片段/静态层/表格坐标/网页地址共同定位一条来源 */
function citationKey(c: Citation): string {
  return [
    c.documentId,
    c.ordinal,
    c.staticKind ?? 'chunk',
    c.tableNo ?? '',
    c.tableRow ?? '',
    c.sourceUrl ?? '',
  ].join('|');
}

/**
 * v2.27：citations 合并——同键保留首条并合并 snippet（取更完整者），
 * 合并后按列表顺序重编 citeIndex（从 1 连续），与资料块编号保持一致。
 * v7.70：同时返回本次入参 citeIndex → 合并后全局编号映射，供工具输出句柄对齐。
 */
export function mergeCitationsWithMap(
  existing: Citation[],
  incoming: Citation[] | undefined,
): { citations: Citation[]; indexMap: Map<number, number> } {
  if (!incoming || incoming.length === 0) {
    return { citations: existing, indexMap: new Map() };
  }
  const merged = existing.map((citation) => ({ ...citation }));
  const seen = new Map<string, number>();
  merged.forEach((citation, index) => seen.set(citationKey(citation), index));
  const indexMap = new Map<number, number>();
  for (const citation of incoming) {
    const key = citationKey(citation);
    let hit = seen.get(key);
    if (hit === undefined) {
      hit = merged.length;
      seen.set(key, hit);
      merged.push({ ...citation });
    } else {
      const prev = merged[hit]!;
      if (citation.snippet && citation.snippet.length > (prev.snippet?.length ?? 0)) {
        merged[hit] = { ...prev, snippet: citation.snippet };
      }
    }
    if (typeof citation.citeIndex === 'number') indexMap.set(citation.citeIndex, hit + 1);
  }
  const citations = merged.map((citation, index) => ({ ...citation, citeIndex: index + 1 }));
  return { citations, indexMap };
}

export function mergeCitations(existing: Citation[], incoming: Citation[] | undefined): Citation[] {
  return mergeCitationsWithMap(existing, incoming).citations;
}

/**
 * v7.70：按合并后的全局引用编号重写工具输出中的资料条目句柄（行首 `[n] 来源：`），
 * 避免二次 knowledge_search 仍从 [1] 编号而引用角标指向首次结果。
 */
export function renumberCitationHandles(output: string, indexMap: Map<number, number>): string {
  if (indexMap.size === 0) return output;
  return output.replace(/^\[(\d+)\] (?=来源：)/gm, (match, raw: string) => {
    const mapped = indexMap.get(Number(raw));
    return mapped === undefined ? match : `[${mapped}] `;
  });
}

/** 仅用于界面摘要的宽容解析，失败返回空对象 */
export function safeParseArgs(call: ToolCall): unknown {
  try {
    return parseToolArgs(call);
  } catch {
    return {};
  }
}

/** 工具调用兜底：模型幻觉出的工具名统一拒绝 */
export function unknownToolResult(name: string): ToolResult {
  return {
    ok: false,
    output: `工具「${name}」未启用或不存在。请仅使用提供的工具，或不使用工具直接回答。`,
    summary: `未知工具：${name}`,
  };
}

interface FetchDegradeTracker {
  /** 本轮 fetch_webpage 各 URL 连续失败计数（跨工具轮共享） */
  failures: Map<string, number>;
  /** 记录降级 URL，并对本轮新降级项向 outgoing 追加一次收尾提示 */
  record(degradedUrls: string[], outgoing: ChatMessage[]): void;
}

/**
 * v2.27：抓取降级追踪——同一 URL 连续失败达上限后不再重试，
 * 收尾轮提示模型基于已获搜索摘要作答、明确说明未取到全文。
 */
/** v7.10 Task 5：chat 回合登记 runControl；每回合独立控制键防并发互相取消，票据清理仍按会话 id */
export function beginChatRunScope(
  deps: {
    desktopRunControl?: DesktopRunControlRegistry;
    cancelRunTickets?: (runId: string, runGeneration?: number) => void;
  },
  conversationId: string,
  baseSignal?: AbortSignal,
) {
  return beginRunControlScope({
    runControl: deps.desktopRunControl,
    runId: conversationId,
    runControlId: `chat:${conversationId}:${randomUUID()}`,
    ...(baseSignal ? { baseSignal } : {}),
    ...(deps.cancelRunTickets ? { cancelRunTickets: deps.cancelRunTickets } : {}),
  });
}

export function createFetchDegradeTracker(): FetchDegradeTracker {
  const seen = new Set<string>();
  return {
    failures: new Map<string, number>(),
    record(degradedUrls, outgoing) {
      const fresh = degradedUrls.filter((url) => !seen.has(url));
      if (fresh.length === 0) return;
      fresh.forEach((url) => seen.add(url));
      outgoing.push({
        role: 'system',
        content: `网页抓取未能取得全文：${fresh.join('、')}。请基于已获得的搜索结果摘要作答，并明确说明未取到原文；不要再请求同一链接。`,
      });
    },
  };
}
