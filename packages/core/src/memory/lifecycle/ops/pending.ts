import type { MemoryRepository } from '@wbfm/database';
import type { MemoryRuleSuggestion } from '@wbfm/shared/types';

/** v5.5：对话内待确认规则（只读；仅本会话未验证且仍生效的规则） */
export function listPendingRuleSuggestions(
  repo: Pick<MemoryRepository, 'listUnverifiedRulesByConversation'>,
  conversationId: string,
  limit = 3,
): MemoryRuleSuggestion[] {
  const capped = Math.max(1, Math.min(5, Math.trunc(limit)));
  return repo.listUnverifiedRulesByConversation(conversationId, capped).map((memory) => ({
    id: memory.id,
    content: memory.content,
    confidence: memory.confidence,
    evidence: memory.evidence ?? [],
  }));
}
