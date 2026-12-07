import type { MemoryRecallTrace } from '../memory-service-types';
import type { RecallCollectResult } from '../lifecycle/memory-recall';

/** 最近召回解释轨迹：仅内存环形缓冲，不保存 query 正文或记忆正文。 */
export function createRecallTraceBuffer(limit = 5) {
  const items: MemoryRecallTrace[] = [];
  return {
    record(input: {
      scene: MemoryRecallTrace['scene'];
      startedAt: number;
      queryLength: number;
      result: RecallCollectResult;
    }): void {
      const { result } = input;
      items.push({
        scene: input.scene,
        at: new Date().toISOString(),
        queryLength: input.queryLength,
        durationMs: Math.max(0, Date.now() - input.startedAt),
        candidates: result.candidates,
        selected: result.memories.length,
        verifiedRules: result.memories.filter(
          (memory) => memory.kind === 'rule' && memory.verificationStatus === 'confirmed',
        ).length,
        dropped: {
          byScore: result.droppedByScore,
          byBudget: result.droppedByBudget,
          byConflict: result.candidates - result.memories.length - result.droppedByBudget,
        },
        channels: result.channels,
        resolutions: result.conflicts.map((conflict) => ({
          memoryId: conflict.winnerId,
          reason: conflict.reason,
        })),
      });
      if (items.length > limit) items.shift();
    },
    list(): MemoryRecallTrace[] {
      return [...items];
    },
  };
}
