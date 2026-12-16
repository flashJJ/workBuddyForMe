'use client';

import * as React from 'react';
import type { AttentionTarget } from '@wbfm/shared/schemas';
import {
  petSpatialContextSchema,
  type PetSpatialContext,
} from '@wbfm/shared/pet';
import { getPetBridge } from '../../pet-bridge';
import {
  applyExternalAttentionEnvelope,
  createExternalAttentionTracker,
} from './external-attention';

/**
 * v7.7 Task 5：订阅主进程外部注意力目标（只读事件 + 首次拉取）。
 * 仅当前 pet 窗口绑定；modelId 切换/卸载时清理订阅与状态，旧目标不进入新会话。
 */
export function useExternalAttentionTarget(modelId: string): AttentionTarget | null {
  const [target, setTarget] = React.useState<AttentionTarget | null>(null);

  React.useEffect(() => {
    const tracker = createExternalAttentionTracker();
    setTarget(null);
    const bridge = getPetBridge();
    if (!bridge?.onAttentionTarget && !bridge?.getAttentionTarget) return;
    let cancelled = false;
    let eventCount = 0;
    let chain = Promise.resolve();

    const readContext = async (): Promise<PetSpatialContext | null> => {
      if (!bridge.getSpatialContext) return null;
      try {
        const parsed = petSpatialContextSchema.safeParse(await bridge.getSpatialContext());
        return parsed.success ? parsed.data : null;
      } catch {
        return null;
      }
    };

    const enqueue = (raw: unknown) => {
      chain = chain.then(async () => {
        if (cancelled) return;
        const context = await readContext();
        if (cancelled) return;
        if (applyExternalAttentionEnvelope(tracker, raw, context)) {
          setTarget(tracker.target);
        }
      }).catch(() => {
        /* 单条 envelope 应用失败保持当前目标，不阻塞后续事件链 */
      });
    };

    const unsubscribe = bridge.onAttentionTarget?.((envelope) => {
      eventCount += 1;
      enqueue(envelope);
    });
    // 首次拉取补订阅前已派发的目标；若期间已有事件到达，以更新的事件为准。
    const initial = bridge.getAttentionTarget?.();
    if (initial) {
      void Promise.resolve(initial)
        .then((raw) => {
          if (!cancelled && eventCount === 0 && raw !== null && raw !== undefined) enqueue(raw);
        })
        .catch(() => {
          /* 首次拉取失败不影响订阅事件后续到达 */
        });
    }
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [modelId]);

  return target;
}
