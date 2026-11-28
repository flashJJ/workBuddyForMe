import { createAssistantRepository } from '@wbfm/database';
import type { Assistant } from '@wbfm/shared/types';
import type { ServiceDeps } from '../../services/base/deps';

/**
 * 自我时间使用的「当前助手」口径：与关系写入一致，
 * 优先开启记忆的助手，缺省取第一个；无助手返回 null。
 */
export function resolveSelfAssistant(deps: ServiceDeps): Assistant | null {
  const assistants = createAssistantRepository(deps.db).list();
  return assistants.find((item) => item.memoryEnabled) ?? assistants[0] ?? null;
}
