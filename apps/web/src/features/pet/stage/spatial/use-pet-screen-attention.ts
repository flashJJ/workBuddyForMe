'use client';

import * as React from 'react';
import type { AttentionTarget } from '@wbfm/shared/schemas';
import { petSpatialContextSchema, type PetSpatialContext } from '@wbfm/shared/pet';
import { getPetBridge } from '../../pet-bridge';
import { resolveScreenAttentionDirection } from './screen-direction';

/** 仅活动屏幕目标期间低频读取；无 IPC 的旧桌面壳保持 null 降级。 */
export function usePetScreenAttention(input: {
  target: AttentionTarget | null;
  getAttentionView: () => unknown;
}) {
  const contextRef = React.useRef<PetSpatialContext | null>(null);
  const target = input.target;
  const getAttentionView = input.getAttentionView;
  const active = Boolean(target && target.kind !== 'yaw');
  const generation = target?.generation ?? 0;

  React.useEffect(() => {
    let cancelled = false;
    if (!active) {
      contextRef.current = null;
      return;
    }
    const read = async () => {
      const bridge = getPetBridge();
      if (!bridge?.getSpatialContext) return;
      try {
        const raw = await bridge.getSpatialContext();
        const parsed = petSpatialContextSchema.safeParse(raw);
        if (!cancelled && parsed.success) {
          contextRef.current = parsed.data;
        }
      } catch {
        // 读取失败保留上一上下文；方向函数会用 TTL/geometryVersion 再校验。
      }
    };
    void read();
    const timer = window.setInterval(() => void read(), 500);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [active, generation]);

  return React.useCallback((current: AttentionTarget, now: number) => {
    const view = input.getAttentionView();
    return resolveScreenAttentionDirection({
      target: current, now, context: contextRef.current,
      view: view as Parameters<typeof resolveScreenAttentionDirection>[0]['view'],
      viewport: { width: window.innerWidth, height: window.innerHeight },
    });
  }, [getAttentionView]);
}
