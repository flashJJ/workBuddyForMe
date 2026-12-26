import type { WorkSignalSnapshot } from '@wbfm/shared';

/** v7.41：侧栏会话运行态（运行中 / 待审批） */
export type ConversationActivity = 'running' | 'approval';

function conversationIdFromLink(deepLink: string): string | null {
  try {
    return new URL(deepLink, 'http://localhost').searchParams.get('conversation');
  } catch {
    return null;
  }
}

/**
 * v7.41：从工作信号快照派生会话运行态。
 * 运行中 = 未终态且 outcome 为 queued/running/waiting 的信号（deepLink 带 conversation）；
 * 待审批 = 审批带 conversationId，且优先级高于运行中。不写库、不改变工作信号契约。
 */
export function deriveConversationActivity(
  snapshot: WorkSignalSnapshot | null,
): Record<string, ConversationActivity> {
  if (!snapshot) return {};
  const result: Record<string, ConversationActivity> = {};
  for (const signal of snapshot.signals) {
    if (signal.endedAt) continue;
    if (signal.outcome !== 'queued' && signal.outcome !== 'running' && signal.outcome !== 'waiting') {
      continue;
    }
    const conversationId = conversationIdFromLink(signal.deepLink);
    if (conversationId) result[conversationId] = 'running';
  }
  for (const approval of snapshot.approvals) {
    if (approval.conversationId) result[approval.conversationId] = 'approval';
  }
  return result;
}
