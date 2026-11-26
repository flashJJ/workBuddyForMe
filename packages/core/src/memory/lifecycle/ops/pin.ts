import type { Memory } from '@wbfm/shared/types';
import { updateMemory, type MemoryUpdateScope } from './update';

/** v5.5：T2 固定项应用——只允许 active 记忆，审计由 updateMemory 统一写入。 */
export async function setMemoryPinned(
  scope: MemoryUpdateScope,
  id: string,
  pinned: boolean,
): Promise<Memory | null> {
  const existing = scope.repo.findById(id);
  if (!existing || existing.status !== 'active') return null;
  return updateMemory(scope, id, { pinned });
}
