import type { AttentionTarget } from '@wbfm/shared/schemas';
import type { ScreenDirection } from '../../performance/attention/director';

export interface AttentionController {
  setAttentionTarget(target: AttentionTarget, resolver?: (target: AttentionTarget, now: number) => ScreenDirection | null): boolean;
  clearAttention(source?: AttentionTarget['source']): void;
}

export interface AttentionInput {
  target: AttentionTarget | null;
  resolver?: (target: AttentionTarget, now: number) => ScreenDirection | null;
}

/** 控制器创建/重建与 React prop 更新共用同一入口；null 显式关闭。 */
export function syncAttentionController(controller: AttentionController | null, input: AttentionInput): void {
  if (!controller) return;
  if (input.target) controller.setAttentionTarget(input.target, input.resolver);
  else controller.clearAttention();
}
