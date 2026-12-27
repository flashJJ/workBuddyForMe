'use client';

import * as React from 'react';
import { MotionContentMenu, type MotionContentSelection } from '@/features/avatar';
import { petOverlayPx, resolvePetOverlayScale } from '../stage/content-box';

interface Props {
  /** 桌宠 controllerRef；VRM 支持 playBehaviorNow / playScriptMotion / playPose */
  controllerRef: React.MutableRefObject<unknown>;
  /** 菜单矩形上报：桌宠窗穿透态下把这块区域并入命中轮廓 */
  onRectChange?: (rect: { x: number; y: number; width: number; height: number } | null) => void;
  /** 真机修复：桌宠伪窗口矩形；提供时贴伪窗口左下角而不是真实大窗角落 */
  bounds?: { x: number; y: number; width: number; height: number } | null;
}

/** v4.0：桌宠的内容包动效选择入口 */
export function PetMotionMenu({ controllerRef, onRectChange, bounds }: Props) {
  const rootRef = React.useRef<HTMLDivElement | null>(null);
  const rectCbRef = React.useRef(onRectChange);
  rectCbRef.current = onRectChange;

  const reportRect = React.useCallback(() => {
    const rect = rootRef.current?.getBoundingClientRect();
    rectCbRef.current?.(
      rect && rect.width > 0 && rect.height > 0
        ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
        : null,
    );
  }, []);

  React.useLayoutEffect(() => reportRect(), [reportRect]);

  React.useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const observer =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => reportRect());
    observer?.observe(el);
    window.addEventListener('resize', reportRect);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', reportRect);
      rectCbRef.current?.(null);
    };
  }, [reportRect]);

  const apply = React.useCallback(
    (selection: MotionContentSelection) => {
      const controller = controllerRef.current as {
        playBehaviorNow?(id: string): boolean;
        playScriptMotion?(id: string, options?: { fadeMs?: number }): boolean;
        playPose?(id: string, holdMs?: number): boolean;
      } | null;
      if (selection.kind === 'behavior') controller?.playBehaviorNow?.(selection.id);
      else if (selection.kind === 'motion') {
        controller?.playScriptMotion?.(selection.id, { fadeMs: 200 });
      } else controller?.playPose?.(selection.id, 2400);
    },
    [controllerRef],
  );

  const hasBounds = Boolean(bounds && bounds.width > 0 && bounds.height > 0);
  const scale = resolvePetOverlayScale(bounds);
  const menuStyle = hasBounds && bounds
    ? {
        left: bounds.x + Math.max(2, Math.round(4 * scale)),
        top: bounds.y + bounds.height - Math.max(2, Math.round(4 * scale)),
        width: Math.max(96, Math.min(224, bounds.width - 8)),
        maxHeight: Math.max(96, bounds.height - 8),
        overflowY: 'auto' as const,
        transform: 'translateY(-100%)',
      }
    : undefined;
  return (
    <div
      ref={rootRef}
      className={`pointer-events-auto ${hasBounds ? 'absolute' : 'fixed bottom-2 left-2'} z-50 w-56`}
      style={menuStyle}
    >
      <MotionContentMenu onApply={apply} fontPx={hasBounds ? petOverlayPx(11, bounds, 8.5) : undefined} />
    </div>
  );
}
