'use client';

import * as React from 'react';
import { petSpatialContextSchema, type PetSpatialContext } from '@wbfm/shared/pet';
import { getPetBridge } from '../../pet-bridge';

const BRIDGE_CONTEXT_POLL_MS = 500;

/**
 * v7.9 Task 6：仅在指示会话活跃时低频读取 pet 窗口 bounds（全局 DIP + 显示代际）。
 * 无会话/显式传入 context/卸载时停止轮询并清理；读取失败 fail-closed 清空上下文。
 */
export function useIndicatorSpatialContext(active: boolean, enabled: boolean): PetSpatialContext | null {
  const [context, setContext] = React.useState<PetSpatialContext | null>(null);
  React.useEffect(() => {
    if (!active || !enabled) {
      setContext(null);
      return;
    }
    const bridge = getPetBridge();
    if (!bridge?.getSpatialContext) {
      setContext(null);
      return;
    }
    let cancelled = false;
    const read = async () => {
      try {
        const parsed = petSpatialContextSchema.safeParse(await bridge.getSpatialContext?.());
        if (!cancelled) setContext(parsed.success ? parsed.data : null);
      } catch {
        /* fail-closed：读取失败清空上下文，避免用旧 bounds 投影。 */
        if (!cancelled) setContext(null);
      }
    };
    void read();
    const timer = window.setInterval(() => void read(), BRIDGE_CONTEXT_POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [active, enabled]);
  return context;
}
