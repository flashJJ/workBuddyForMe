import { createSelfRepository } from '@wbfm/database';
import type { TraceHandle } from '@wbfm/ai';
import type { ResolvedChatTarget } from '../../chat/context/model-resolver';
import type { ServiceDeps } from '../../services/base/deps';
import { createSettingsService } from '../../services/settings/settings-service';
import { recordSelfEvent } from '../self-audit';
import { extractSelfTurn, type SelfExtractMessage } from './self-extract';
import { applySelfExtraction, type ApplySelfExtractionResult } from './self-extract-apply';
import { resolveSelfKey } from '../self-key';

/**
 * v5.8 回合后自我抽取（旁路任务）：
 * - 跟在操作者记忆抽取之后，独立 try/catch，失败只告警；
 * - 关闭开关、未建档、档案暂停时不调用模型；
 * - 同一会话连续 3 次空结果后暂停 30 分钟，避免每轮白发请求。
 */

export const SELF_EXTRACT_EMPTY_STREAK_SKIP = 3;
const EMPTY_STREAK_WINDOW_MS = 30 * 60 * 1000;

interface EmptyStreakState {
  count: number;
  at: number;
}

const emptyStreaks = new Map<string, EmptyStreakState>();

/** 测试与长会话清理：重置节流状态 */
export function resetSelfExtractThrottle(): void {
  emptyStreaks.clear();
}

/** 连续空结果达阈值且在窗口内 → 本轮不调用模型 */
export function shouldCallSelfExtractor(conversationId: string, now = Date.now()): boolean {
  const state = emptyStreaks.get(conversationId);
  if (!state) return true;
  if (now - state.at > EMPTY_STREAK_WINDOW_MS) {
    emptyStreaks.delete(conversationId);
    return true;
  }
  return state.count < SELF_EXTRACT_EMPTY_STREAK_SKIP;
}

function markEmpty(conversationId: string, now = Date.now()): void {
  const state = emptyStreaks.get(conversationId);
  if (!state || now - state.at > EMPTY_STREAK_WINDOW_MS) {
    emptyStreaks.set(conversationId, { count: 1, at: now });
    return;
  }
  emptyStreaks.set(conversationId, { count: state.count + 1, at: now });
}

function markNonEmpty(conversationId: string): void {
  emptyStreaks.delete(conversationId);
}

export interface PostTurnSelfMemoryParams {
  target: ResolvedChatTarget;
  conversationId: string;
  sourceMessageId: string;
  /** 最近若干条消息（时间正序，含本轮） */
  messages: SelfExtractMessage[];
  signal?: AbortSignal;
  traceParent?: TraceHandle | null;
}

function toExtractMessages(messages: SelfExtractMessage[]): SelfExtractMessage[] {
  return messages
    .filter((message) => message.content.trim().length > 0)
    .slice(-6)
    .map((message) => ({ ...message, content: message.content.slice(0, 2000) }));
}

export async function runPostTurnSelfMemory(
  deps: ServiceDeps,
  params: PostTurnSelfMemoryParams,
): Promise<ApplySelfExtractionResult | null> {
  let selfKey: string | null = null;
  try {
    const settings = createSettingsService(deps).get();
    if (settings.selfMemoryEnabled === false) return null;

    selfKey = resolveSelfKey(deps);
    const repo = createSelfRepository(deps.db);
    const profile = repo.profile.find(selfKey);
    if (!profile || profile.status !== 'active') return null;

    const messages = toExtractMessages(params.messages);
    if (messages.length === 0) return null;
    if (!shouldCallSelfExtractor(params.conversationId)) return null;

    const existingSubjects = repo.memories
      .list(selfKey, { status: 'active', limit: 50 })
      .map((item) => item.subjectKey)
      .filter((key): key is string => Boolean(key));

    const extracted = await extractSelfTurn({
      target: params.target,
      profile,
      messages,
      existingSubjects,
      signal: params.signal,
      traceParent: params.traceParent,
    });

    if (extracted.memories.length === 0 && extracted.desires.length === 0) {
      markEmpty(params.conversationId);
      return null;
    }
    markNonEmpty(params.conversationId);
    return applySelfExtraction(deps, {
      selfKey,
      extracted,
      conversationId: params.conversationId,
      sourceMessageId: params.sourceMessageId,
    });
  } catch (error) {
    if (selfKey) {
      recordSelfEvent(deps, {
        selfKey,
        actor: 'system',
        action: 'memory.extract_failed',
        summary: error instanceof Error ? error.message : String(error),
      });
    }
    console.warn(
      `[wbfm] 自我记忆抽取失败，本轮跳过：${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return null;
  }
}
