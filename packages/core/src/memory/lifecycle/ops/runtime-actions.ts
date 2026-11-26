import type { MemoryRepository } from '@wbfm/database';
import type { ServiceDeps } from '../../../services/base/deps';
import { readMemoryChain } from './chain';
import { createMemoryChangesReader } from './changes';
import { setMemoryPinned } from './pin';

/** v5.5：记忆服务只读/固定项动作的装配（避免服务门面继续膨胀）。 */
export function createMemoryReadActions(deps: ServiceDeps, repo: MemoryRepository) {
  return {
    /** 只允许 active 记忆；审计由 updateMemory 写入 */
    setPinned: (id: string, pinned: boolean) => setMemoryPinned({ deps, repo }, id, pinned),
    /** 记忆 + 工作区变更追溯 */
    changes: createMemoryChangesReader(deps.db),
    /** subjectKey 版本链 */
    chain: (id: string) => readMemoryChain(repo, id),
  };
}
