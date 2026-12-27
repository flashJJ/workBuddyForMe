'use client';

import * as React from 'react';
import type { AvatarScreenRect } from '../performance/screen-rect';

/** 真机修复：主窗内嵌 VRM 点击分区（与 Live2D 摸头交互一致） */
export type VrmClickKind = 'none' | 'head' | 'body';

export function classifyVrmClick(
  point: { x: number; y: number },
  box: { width: number; height: number },
  modelRect: { x: number; y: number; width: number; height: number } | null | undefined,
): VrmClickKind {
  if (!(box.width > 0) || !(box.height > 0)) return 'none';
  if (modelRect && modelRect.width > 0 && modelRect.height > 0) {
    const inside = point.x >= modelRect.x - 8 && point.x <= modelRect.x + modelRect.width + 8 &&
      point.y >= modelRect.y - 8 && point.y <= modelRect.y + modelRect.height + 8;
    if (!inside) return 'none';
    return point.y <= modelRect.y + modelRect.height * 0.34 ? 'head' : 'body';
  }
  // 包围盒尚未上报时按高度上 45% 视作头部
  return point.y <= box.height * 0.45 ? 'head' : 'body';
}

export function handleVrmCanvasClick(
  event: React.MouseEvent<HTMLDivElement>,
  options: {
    modelRect: AvatarScreenRect | null;
    controller: { tap?: () => void } | null;
    onHeadTouch?: () => void;
  },
): void {
  if (event.defaultPrevented) return;
  const host = event.currentTarget;
  const box = host.getBoundingClientRect();
  if (!(box.width > 0) || !(box.height > 0)) return;
  const kind = classifyVrmClick(
    { x: event.clientX - box.left, y: event.clientY - box.top },
    { width: box.width, height: box.height },
    options.modelRect,
  );
  if (kind === 'none') return;
  if (kind === 'head') {
    options.onHeadTouch?.();
    return;
  }
  options.controller?.tap?.();
}

/** 画布加载/错误提示层（从 vrm-canvas 外提，守 300 行门禁） */
export function VrmCanvasStatusOverlay({
  ready,
  error,
  loadingText,
}: {
  ready: boolean;
  error: string | null;
  loadingText: string;
}) {
  if (error) {
    return (
      <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/5 text-xs text-destructive">
        {error}
      </div>
    );
  }
  if (ready) return null;
  return (
    <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/5 text-xs text-muted-foreground">
      {loadingText}
    </div>
  );
}
