import type { GenerationOutcomeView } from '@wbfm/shared/schemas';

/**
 * v6.15 M3：最近生成结果环形缓冲（进程内，重启清空）。
 *
 * 只服务生成质量报告：不写库、不上传；由定时 tick 与手动生成写入。
 */
export const GENERATION_OUTCOME_LIMIT = 20;

const outcomes: GenerationOutcomeView[] = [];

export function recordGenerationOutcome(outcome: GenerationOutcomeView): void {
  outcomes.push(outcome);
  if (outcomes.length > GENERATION_OUTCOME_LIMIT) {
    outcomes.splice(0, outcomes.length - GENERATION_OUTCOME_LIMIT);
  }
}

export function recentGenerationOutcomes(): readonly GenerationOutcomeView[] {
  return [...outcomes];
}

export function resetGenerationOutcomesForTest(): void {
  outcomes.length = 0;
}
