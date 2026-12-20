'use client';

import * as React from 'react';
import type { CSSProperties } from 'react';
import type { TargetIndicatorView } from './indicator-contract';
import {
  resolveIndicatorLabelPlacement,
  type IndicatorGeometry,
  type IndicatorLabelPlacement,
} from './indicator-geometry';

const NO_POINTER: CSSProperties = { pointerEvents: 'none' };

export interface TargetHighlightLayerProps {
  view: TargetIndicatorView;
  /** 由 pet 窗口 bounds 与目标 dipGlobal 矩形投影得到；null 时只显示提示标签，不伪造坐标。 */
  geometry: IndicatorGeometry | null;
  /** 标签安全落位（生产由 hook 按真实视口计算；缺省按 270×480 桌宠视口兜底，测试兼容）。 */
  labelPlacement?: IndicatorLabelPlacement | null;
}

/**
 * v7.9 Task 6：非拦截目标高亮层（pet 渲染层安全裁剪替代）。
 * 根节点与所有装饰 pointer-events:none，不创建可聚焦控件、不建新窗口、不写桌面。
 * 完整全屏桌面框需 desktop overlay，本组件只投影到 pet 窗口可见区域（窗口外仅边缘标记/引线）。
 */
export function TargetHighlightLayer({ view, geometry, labelPlacement }: TargetHighlightLayerProps) {
  const uncertain = view.tone === 'uncertain';
  const frameClass = uncertain ? 'border-amber-400/80 bg-amber-300/10' : 'border-sky-400/90 bg-sky-300/10';
  const markerClass = uncertain ? 'bg-amber-400 ring-amber-400/40' : 'bg-sky-400 ring-sky-400/40';
  const strokeClass = uncertain ? 'stroke-amber-400' : 'stroke-sky-400';
  const anchor = geometry?.marker ?? (geometry?.frame
    ? { x: geometry.frame.x + geometry.frame.width / 2, y: geometry.frame.y + geometry.frame.height }
    : null);
  const rows = view.confirmed ? 2 : 1;
  const placement = labelPlacement ?? resolveIndicatorLabelPlacement({
    anchor,
    viewport: { width: 270, height: 480 },
    rows,
  });
  const alignClass = placement?.align === 'left'
    ? 'items-start'
    : placement?.align === 'right' ? 'items-end' : 'items-center';

  return (
    <div
      data-testid="pet-target-highlight-layer"
      data-indicator-session={view.sessionKey}
      data-indicator-tone={view.tone}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-20 overflow-hidden"
      style={NO_POINTER}
    >
      {geometry?.frame && (
        <div
          data-testid="pet-target-highlight-frame"
          aria-hidden="true"
          className={`pointer-events-none absolute rounded-md border-2 border-dashed ${frameClass}`}
          style={{
            ...NO_POINTER,
            left: geometry.frame.x,
            top: geometry.frame.y,
            width: geometry.frame.width,
            height: geometry.frame.height,
          }}
        />
      )}
      {geometry?.leader && (
        <svg
          data-testid="pet-target-highlight-leader"
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full"
          style={NO_POINTER}
        >
          <line
            aria-hidden="true"
            className={`pointer-events-none ${strokeClass}`}
            style={NO_POINTER}
            x1={geometry.leader.x1}
            y1={geometry.leader.y1}
            x2={geometry.leader.x2}
            y2={geometry.leader.y2}
            strokeWidth={2}
            strokeDasharray="5 4"
            strokeLinecap="round"
          />
        </svg>
      )}
      {geometry?.marker && (
        <div
          data-testid="pet-target-highlight-marker"
          data-edge={geometry.marker.side}
          aria-hidden="true"
          className={`pointer-events-none absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ${markerClass}`}
          style={{ ...NO_POINTER, left: geometry.marker.x, top: geometry.marker.y }}
        />
      )}
      <div
        data-testid="pet-target-highlight-label-wrap"
        aria-hidden="true"
        className={`pointer-events-none absolute inset-x-2 flex flex-col gap-0.5 ${alignClass}`}
        style={{ ...NO_POINTER, top: placement?.top ?? 8 }}
      >
        <span
          data-testid="pet-target-highlight-label"
          aria-hidden="true"
          className="pointer-events-none max-w-full truncate rounded bg-background/80 px-1.5 py-0.5 text-[10px] text-foreground/80"
          style={NO_POINTER}
        >
          {view.overlayLabel}
        </span>
        {view.confirmed && (
          <span
            data-testid="pet-target-highlight-confirmed-hint"
            aria-hidden="true"
            className="pointer-events-none max-w-full truncate rounded bg-background/70 px-1.5 py-0.5 text-[9px] text-muted-foreground"
            style={NO_POINTER}
          >
            {view.copy.confirmedOverlayHint}
          </span>
        )}
      </div>
    </div>
  );
}
