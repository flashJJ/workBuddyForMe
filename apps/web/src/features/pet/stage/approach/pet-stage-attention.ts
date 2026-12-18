import type { AttentionTarget } from '@wbfm/shared/schemas';

export interface PetStageAttentionSources {
  explicit: AttentionTarget | null;
  external: AttentionTarget | null;
  approach: AttentionTarget | null;
  dev: AttentionTarget | null;
}

/**
 * PetStage 单一 attentionTarget 选择优先级：
 * 显式 prop > 主进程外部目标 > v7.9 approach 本地派生 > dev 注入。
 * 保持既有 explicit/external/dev 相对顺序不变，approach 仅在其间补位。
 */
export function selectPetStageAttentionTarget(sources: PetStageAttentionSources): AttentionTarget | null {
  return sources.explicit ?? sources.external ?? sources.approach ?? sources.dev ?? null;
}
