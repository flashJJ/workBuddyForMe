'use client';

import * as React from 'react';
import type { WbfmPetBridge } from '@wbfm/shared/pet';
import type { AvatarScreenRect } from '@/features/avatar';
import {
  normalizePetContentRect,
  resolvePetPseudoWindow,
  type PetStageRect,
} from './pseudo-window';

function readViewport(): { width: number; height: number } {
  if (typeof window === 'undefined') return { width: 0, height: 0 };
  return { width: window.innerWidth, height: window.innerHeight };
}

/**
 * 真机修复：桌宠可见内容框接线。
 * - 把 VRM 可见包围盒（onModelRect）归一化上报主进程，用于漫游边缘回弹；
 * - 同源推导伪窗口矩形（背景画框/木框/剧本按钮/气泡锚点）。
 */
export function usePetContentBox(
  bridge: WbfmPetBridge | null,
  onModelRect: (rect: AvatarScreenRect | null) => void,
): { pseudoRect: PetStageRect; onModelRect: (rect: AvatarScreenRect | null) => void } {
  const [modelRect, setModelRect] = React.useState<AvatarScreenRect | null>(null);
  const [viewport, setViewport] = React.useState<{ width: number; height: number }>(() => readViewport());
  const onModelRef = React.useRef(onModelRect);
  onModelRef.current = onModelRect;
  const lastReportedRef = React.useRef('__init__');

  const report = React.useCallback(
    (rect: AvatarScreenRect | null, vp: { width: number; height: number }) => {
      const normalized = normalizePetContentRect(rect, vp);
      const key = normalized ? JSON.stringify(normalized) : 'null';
      if (key === lastReportedRef.current) return;
      lastReportedRef.current = key;
      bridge?.reportContentRect?.(normalized);
    },
    [bridge],
  );

  const handleModelRect = React.useCallback(
    (rect: AvatarScreenRect | null) => {
      onModelRef.current(rect);
      setModelRect(rect);
      report(rect, readViewport());
    },
    [report],
  );

  React.useEffect(() => {
    const sync = () => {
      const next = readViewport();
      setViewport(next);
      report(modelRect, next);
    };
    sync();
    window.addEventListener('resize', sync);
    return () => window.removeEventListener('resize', sync);
  }, [modelRect, report]);

  React.useEffect(
    () => () => {
      bridge?.reportContentRect?.(null);
    },
    [bridge],
  );

  const pseudoRect = React.useMemo(
    () => resolvePetPseudoWindow(viewport, modelRect),
    [viewport, modelRect],
  );
  return { pseudoRect, onModelRect: handleModelRect };
}
