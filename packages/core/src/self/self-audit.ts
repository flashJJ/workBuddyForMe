import { createSelfRepository } from '@wbfm/database';
import type { SelfEventAction } from '@wbfm/shared/types';
import type { ServiceDeps } from '../services/base/deps';

/** v5.8：自我体系审计的统一入口（只记摘要，不写正文）。 */
export function recordSelfEvent(
  deps: ServiceDeps,
  fields: {
    selfKey: string;
    actor: 'self' | 'user' | 'system';
    action: SelfEventAction;
    targetKind?: string;
    targetId?: string | null;
    summary?: string | null;
    /** 指定事件时间（测试/回填用；缺省当前时间） */
    at?: string;
  },
): void {
  try {
    const { at, ...rest } = fields;
    createSelfRepository(deps.db).events.record({ ...rest, createdAt: at });
  } catch (error) {
    // 审计失败不影响主流程（与记忆审计同口径）
    console.warn(
      `[wbfm] 自我审计写入失败：${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
