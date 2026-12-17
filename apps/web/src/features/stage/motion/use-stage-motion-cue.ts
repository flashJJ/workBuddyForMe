'use client';

import * as React from 'react';
import type { MotionDirection, StageSlot } from '@wbfm/shared/schemas';
import type { StageMotionCue } from '../theater/stage-motion-cue';

interface StageMotionController {
  playScriptMotion?(id: string, options?: { fadeMs?: number; direction?: MotionDirection }): boolean;
  playBehaviorNow?(id: string): boolean;
  playVrmaDirective?(
    id: string,
    requestKey: string,
    options?: { loop?: boolean; fadeMs?: number; signal?: AbortSignal },
  ): Promise<{ ok: true } | { ok: false; reason?: string; detail: string }>;
  stopVrmaDirective?(requestKey?: string): boolean;
  getHandProp?(): { hand: 'left' | 'right' | 'both' } | null;
}

let stageVrmaSerial = 0;

/** 单席动作 cue；requestKey 只属于当前 cue，重试只等待控制器就绪。 */
export function useStageMotionCue(args: {
  enabled: boolean;
  slot: StageSlot;
  cue: StageMotionCue | null | undefined;
  cueKey: number | undefined;
  controllerRef: React.RefObject<unknown>;
}): void {
  const { enabled, cue, cueKey } = args;
  const activeKey = cue && cueKey !== undefined ? cueKey : null;
  React.useEffect(() => {
    if (!enabled || !cue || cueKey === undefined) return;
    let disposed = false;
    let attempts = 0;
    let timer: number | undefined;
    let request: { key: string; abort: AbortController } | null = null;
    const stopRequest = () => {
      if (!request) return;
      request.abort.abort();
      const controller = args.controllerRef.current as StageMotionController | null;
      controller?.stopVrmaDirective?.(request.key);
      request = null;
    };
    const dispose = () => {
      disposed = true;
      if (timer !== undefined) window.clearInterval(timer);
      stopRequest();
    };
    const play = (): boolean => {
      if (disposed) return true;
      const controller = args.controllerRef.current as StageMotionController | null;
      if (!controller) return false;
      if (cue.kind === 'behavior') return controller.playBehaviorNow?.(cue.id) ?? false;
      if (cue.kind === 'motion') {
        const options: { fadeMs?: number; direction?: MotionDirection } = { fadeMs: cue.fadeMs };
        if (cue.direction) options.direction = cue.direction;
        return controller.playScriptMotion?.(cue.id, options) ?? false;
      }
      if (cue.direction) {
        console.warn('[StageActor] VRMA 暂无 direction 变体，已忽略方向:', cue.id, cue.direction);
      }
      if (controller.getHandProp?.()) {
        console.warn('[StageActor] 持物期间跳过 VRMA；BoneMask 融合尚未启用:', cue.id);
        return true; // 不等待持物消失后突然播放。
      }
      if (!controller.playVrmaDirective) return true;
      const requestKey = `stage-vrma:${args.slot}:${++stageVrmaSerial}`;
      const abort = new AbortController();
      request = { key: requestKey, abort };
      void controller.playVrmaDirective(cue.id, requestKey, {
        loop: cue.loop, fadeMs: cue.fadeMs, signal: abort.signal,
      }).then((result) => {
        if (request?.key !== requestKey || abort.signal.aborted || result.ok) return;
        if (result.reason !== 'cancelled') {
          console.warn('[StageActor] VRMA 加载/播放失败:', cue.id, result.reason ?? 'unknown');
        }
      }).catch(() => {
        /* VRMA 播放 Promise 已在 then 处理失败原因；此处忽略未处理的终止拒绝 */
      });
      return true;
    };
    if (!play()) {
      timer = window.setInterval(() => {
        attempts += 1;
        if (disposed || play() || attempts >= 20) {
          if (timer !== undefined) window.clearInterval(timer);
        }
      }, 400);
    }
    return dispose;
    // cue 对象每次渲染重建，触发只看序号；动作 id 在 effect 首帧固化。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey, enabled]);
}
