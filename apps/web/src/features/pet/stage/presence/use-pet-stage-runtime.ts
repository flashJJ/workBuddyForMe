'use client';

import * as React from 'react';
import type { PetWorkBase } from '@wbfm/shared';
import { SESSION_PRIORITY } from '@wbfm/shared/schemas';
import type { PetPresenceState } from '@wbfm/shared/pet';
import { getPetBridge } from '../../pet-bridge';
import { registerPetSessionSnapshot } from '@/features/avatar';
import type { PerformanceSessionRuntime } from '@/features/stage/session';
import { usePetPresence } from './use-pet-presence';

export interface PetStageRuntime {
  presenceState: PetPresenceState;
  /** v5.7：连续输入中（驱动行为切换与 data-typing） */
  typing: boolean;
  /** v7.66：活跃期鼠标活动脉冲计数 */
  mousePulse: number;
  quiet: boolean;
  /** 首次摸头只上报一次；主进程落 pet-first-run.json */
  reportFirstTouch: () => void;
}

type BehaviorController = {
  playBehavior?: (behavior: string) => boolean;
  playBehaviorNow?: (behavior: string) => boolean;
  stopBehavior?: (id?: string, clearQueue?: boolean) => boolean;
} | null;

/** v5.6：把在场/首次互动从 PetStage 编排中抽出，减少舞台组件体积 */
export function usePetStageRuntime(options: {
  workState: PetWorkBase;
  canPlay: boolean;
  quiet: boolean;
  isScriptPlaying?: () => boolean;
  controllerRef: React.RefObject<unknown>;
  /** PetStage 共享 runtime；必填，避免缺省回退全局舞台 facade（U1-2 P2-4）。 */
  session: PerformanceSessionRuntime;
}): PetStageRuntime {
  const session = options.session;
  // v6.13 M4：把会话快照接到 __petDebug.session（avatar 侧只持有 getter，不反向依赖 stage）
  React.useEffect(() => {
    registerPetSessionSnapshot(() => session.getSnapshot());
    return () => registerPetSessionSnapshot(null);
  }, [session]);
  // v6.13 M2：presence 行为切换改由演出会话（body 通道）写入，这里登记 writer
  React.useEffect(
    () =>
      session.bind({
        body: (intent) => {
          const controller = options.controllerRef.current as BehaviorController;
          if (typeof intent.payload !== 'string') return;
          if (intent.owner === 'presence') {
            // presence 常驻状态：回 idle 用 stop 释放行为（避免 behavior.idle 循环抢占/阻塞漫游步态），
            // 切到其它行为须抢占，否则 work-focus 等循环行为会把后一个行为永久排队。
            if (intent.payload === 'behavior.idle') controller?.stopBehavior?.();
            else if (controller?.playBehaviorNow) controller.playBehaviorNow(intent.payload);
            else controller?.playBehavior?.(intent.payload);
          } else controller?.playBehavior?.(intent.payload);
        },
      }),
    [options.controllerRef, session],
  );
  // v6.14 M0：写入口只剩会话；presence 行为由 body writer 落到控制器
  const playBehavior = React.useCallback((id: string) => {
    const at = Math.round(performance.now());
    session.submit({
      id: `presence:${id}:${at}`, owner: 'presence', channel: 'body',
      regions: ['upperBody'], priority: SESSION_PRIORITY.motion, at, payload: id,
    });
  }, [session]);
  // v6.9.2：场景组由道具层按当前行为绑定（behavior.work-focus → scene.desk-work），
  // presence 不再自己记账挂载，避免换模型/打断后「行为还在、桌子丢了」。
  const presence = usePetPresence({
    workState: options.workState,
    canPlay: options.canPlay,
    isScriptPlaying: options.isScriptPlaying,
    playBehavior,
  });
  const fired = React.useRef(false);
  const reportFirstTouch = React.useCallback(() => {
    if (fired.current) return;
    fired.current = true;
    getPetBridge()?.reportFirstInteraction('touch');
  }, []);
  return {
    presenceState: presence.state,
    typing: presence.typing,
    mousePulse: presence.mousePulse,
    quiet: options.quiet,
    reportFirstTouch,
  };
}
