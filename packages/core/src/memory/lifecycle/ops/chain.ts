import type { MemoryRepository } from '@wbfm/database';
import type { Memory, MemoryChainEntry } from '@wbfm/shared/types';

/** v5.5：subjectKey 版本链（无 subjectKey 时返回单条；只读）。 */
export function readMemoryChain(
  repo: Pick<MemoryRepository, 'findById' | 'listChainBySubjectKey'>,
  id: string,
): MemoryChainEntry[] {
  const memory = repo.findById(id);
  if (!memory) return [];
  const rows = memory.subjectKey
    ? repo.listChainBySubjectKey(memory.subjectKey, {
        scope: memory.scope,
        assistantId: memory.assistantId,
        conversationId: memory.sourceConversationId,
      })
    : [memory];
  return (rows.length > 0 ? rows : [memory]).map(toEntry);
}

function toEntry(memory: Memory): MemoryChainEntry {
  return {
    id: memory.id,
    version: memory.version,
    content: memory.content,
    status: memory.status,
    validFrom: memory.validFrom,
    validTo: memory.validTo,
    supersededBy: memory.supersededBy,
    createdAt: memory.createdAt,
  };
}
