import * as React from 'react';
import type { VrmController } from '../vrm-controller';
import { syncAttentionController, type AttentionInput } from './attention-controller-sync';

export type { AttentionInput } from './attention-controller-sync';

/** 只把 pet 目标交给 controller；null 清空候选，卸载时释放 Director 状态。 */
export function useVrmAttention(
  controller: React.MutableRefObject<VrmController | null>,
  input: AttentionInput,
): React.MutableRefObject<AttentionInput> {
  const latest = React.useRef(input);
  latest.current = input;
  const { target, resolver } = input;
  React.useEffect(() => {
    syncAttentionController(controller.current, { target, resolver });
  }, [controller, target, resolver]);
  React.useEffect(() => () => controller.current?.clearAttention(), [controller]);
  return latest;
}
