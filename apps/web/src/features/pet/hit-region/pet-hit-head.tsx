'use client';

import * as React from 'react';
import type { WbfmPetBridge } from '@wbfm/shared/pet';
import type { InteractionEvent } from '@wbfm/shared/schemas';
import type { Live2dController } from '@/features/avatar';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useRaisedGesture, type PetInteractionController } from '../stage/use-pet-raised';
import { usePetDragLifecycle } from '../stage/interaction/use-pet-drag-lifecycle';
import {
  DRAG_THRESHOLD_PX,
  HEAD_HIT_STYLE,
  LONGPRESS_THRESHOLD_MS,
} from '../stage/interaction/pet-hit-region-styles';
import { useHitRegionGate } from './pet-hit-region-gate';

/**
 * 桌宠头部互动命中盒（v7.22 从 pet-hit-regions.tsx 拆出，保持 260 行预警线以下）。
 * 命中盒常量与主进程 PetDragController 的判定保持同一份口径。
 */

export interface PetHitRegionProps {
  bridge: WbfmPetBridge | null;
  controllerRef: React.MutableRefObject<Live2dController | null>;
  /** 交给 Resolver 门控 + ActionExecutor 执行，并 emit 到 TriggerBus */
  resolveAndDispatch: (event: InteractionEvent) => void;
  /** 越过阈值进入拖拽时取消剧情/外部表演；普通点击不触发。 */ onDragBegin?: () => void;
  /** 已建立的拖拽结束或取消时上报；未进入拖拽不上报。 */
  onDragEnd?: (phase: 'end' | 'cancel') => void;
  /** v6.4 M1：双击头部触发（打开私聊独立窗） */
  onActivate?: () => void;
}

/** 头部互动盒（上部 27%）：单击摸头 / 长按持续 loop / 拖拽移动 / 双击回主窗 / 右键菜单 */
export function PetHitHead({ bridge, controllerRef, resolveAndDispatch, onDragBegin, onDragEnd, onActivate }: PetHitRegionProps) {
  const { t } = useI18n();
  const pressStartPosRef = React.useRef<{ x: number; y: number; at: number }>({
    x: 0,
    y: 0,
    at: 0,
  });
  const pressMovedRef = React.useRef<boolean>(false);
  const drag = usePetDragLifecycle({ bridge, onBegin: onDragBegin, onEnd: onDragEnd });
  const bridgeActiveRef = drag.activeRef;
  const pointerDownRef = React.useRef<boolean>(false);
  const pointerIdRef = React.useRef<number | null>(null);
  const longPressTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressFiredRef = React.useRef<boolean>(false); // 长按已触发过 → 挡 onClick tap
  const raised = useRaisedGesture(controllerRef, resolveAndDispatch);
  const gate = useHitRegionGate();
  React.useEffect(
    () => () => {
      if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
    },
    [],
  );

  return (
    <div
      data-testid="pet-hithead"
      style={HEAD_HIT_STYLE}
      className="absolute z-10 cursor-pointer"
      title={t('pet.stage.headHint')}
      onPointerDown={(e) => {
        if (e.button !== 0 || (pointerDownRef.current && pointerIdRef.current !== e.pointerId)) return;
        if (!gate.claim()) return;
        if (bridgeActiveRef.current) drag.finish('cancel');
        pointerIdRef.current = e.pointerId;
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* 指针已释放 */ }
        pointerDownRef.current = true;
        // 用屏幕坐标：窗口跟手拖动后 clientY 不再变化，会把「拎起」判定卡在拖拽阶段
        pressStartPosRef.current = { x: e.screenX, y: e.screenY, at: performance.now() };
        pressMovedRef.current = false;
        bridgeActiveRef.current = false;
        longPressFiredRef.current = false; raised.reset(); // 重置长按标记
        (controllerRef.current as unknown as PetInteractionController | null)?.startInteraction?.('head-touch');
        if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = setTimeout(() => {
          if (!pressMovedRef.current && !bridgeActiveRef.current) {
            longPressFiredRef.current = true;
            resolveAndDispatch({ kind: 'touch', region: 'head', gesture: 'longpress' });
          }
        }, LONGPRESS_THRESHOLD_MS);
      }}
      onPointerMove={(e) => {
        if (!pointerDownRef.current || pointerIdRef.current !== e.pointerId) return;
        // 自愈：OS 层面左键已松开（buttons=0）时，任何指针移动都不能算拖拽。
        // 命中盒的 pointerup 在指针移出盒子/丢指针捕获时可能收不到，会留下「幽灵按下」状态，
        // 之后仅悬停就会持续 dragBegin/dragTo，把窗口按陈旧偏移一路带着走
        //（表现：鼠标一靠近桌宠就被挪走、怎么追都追不上）。
        if (e.buttons === 0) {
          if (bridgeActiveRef.current) drag.finish('cancel');
          else (controllerRef.current as unknown as PetInteractionController | null)?.endInteraction?.();
          raised.release();
          pointerDownRef.current = pressMovedRef.current = false;
          pointerIdRef.current = null; gate.release();
          return;
        }
        // 穿透态 forward=true 时 pointermove 也会到达渲染层，但没有 pointerdown——
        // 必须确认按下确实发生过才进入拖拽判定，避免假 dragBegin 把窗口追着光标拖
        if (!pointerDownRef.current) return;
        const start = pressStartPosRef.current;
        const dx = e.screenX - start.x;
        const dy = e.screenY - start.y;
        // 轴对齐 AND 判定（和主进程 PetDragController 保持一致），避免对角线方向误触发
        if (Math.abs(dx) >= DRAG_THRESHOLD_PX || Math.abs(dy) >= DRAG_THRESHOLD_PX) {
          pressMovedRef.current = true;
          raised.move(dy);
          if (longPressTimerRef.current) {
            clearTimeout(longPressTimerRef.current);
            longPressTimerRef.current = null;
          }
          // head 区域也支持拖拽移动窗口
          if (!bridgeActiveRef.current) {
            bridge?.dragBegin();
            drag.begin();
            (controllerRef.current as unknown as PetInteractionController | null)?.endInteraction?.();
          }
        }
        // 拖拽已激活 → 持续调 dragTo 更新位置
        if (bridgeActiveRef.current) {
          bridge?.dragTo();
        }
      }}
      onClick={(e) => {
        // 长按已触发 → 跳过 tap（否则 flashExpression(joy) 会覆盖 longpress 的 surprise）
        if (longPressFiredRef.current) {
          longPressFiredRef.current = false;
          return;
        }
        // 双击的第二下交给 onDoubleClick（回主窗）；拖拽松手补发的 click 也不算摸头
        if (gate.consumeRejectedClick() || e.detail > 1 || pressMovedRef.current) return;
        resolveAndDispatch({ kind: 'touch', region: 'head', gesture: 'tap' });
      }}
      onPointerUp={(e) => {
        if (!pointerDownRef.current || pointerIdRef.current !== e.pointerId) return;
        pointerIdRef.current = null; gate.release();
        pointerDownRef.current = false; raised.release();
        (controllerRef.current as unknown as PetInteractionController | null)?.endInteraction?.();
        if (bridgeActiveRef.current) drag.finish('end');
        if (longPressTimerRef.current) {
          clearTimeout(longPressTimerRef.current);
          longPressTimerRef.current = null;
        }
      }}
      onPointerCancel={(e) => {
        if (!pointerDownRef.current || pointerIdRef.current !== e.pointerId) return;
        pointerIdRef.current = null; gate.release();
        pointerDownRef.current = false; raised.release();
        (controllerRef.current as unknown as PetInteractionController | null)?.endInteraction?.();
        if (bridgeActiveRef.current) drag.finish('cancel');
        if (longPressTimerRef.current) {
          clearTimeout(longPressTimerRef.current);
          longPressTimerRef.current = null;
        }
      }}
      onDoubleClick={() => onActivate?.()}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
        bridge?.showMenu();
      }}
    />
  );
}
