'use client';

import * as React from 'react';
import type {
  VoiceClaimReason,
  VoiceOwnerSnapshot,
  VoiceWindowRole,
  WbfmVoiceBridge,
} from '@wbfm/shared/pet';
import { resolveVoiceOwner } from './voice-outlet-owner';

export interface VoiceOutletRuntime {
  role: VoiceWindowRole;
  isOwner: boolean;
  epoch: number;
  /** 同步 owner 快照：发送前与音频帧闭包必须读它，不能等 React 重渲染 */
  isOwnerRef: React.MutableRefObject<boolean>;
  claim(reason: VoiceClaimReason): Promise<boolean>;
  release(): Promise<void>;
}

let requestSeq = 0;

/** requestId 只需窗口内唯一且 ≤64 字符 */
function nextRequestId(): string {
  requestSeq += 1;
  return `voice-${Date.now().toString(36)}-${requestSeq}`;
}

function readBridge(): WbfmVoiceBridge | null {
  if (typeof window === 'undefined') return null;
  return window.wbfm?.voice ?? null;
}

/**
 * v6.4 M2：语音出口租约（渲染层视图）。
 *
 * - 挂载后 getState 对齐，订阅 owner 变更；
 * - claim 结果先写 isOwnerRef 再 setState，保证随后发起的请求带 tts:true；
 * - 卸载时 best-effort 释放（关窗由主进程兜底）。
 */
export function useVoiceOutlet(role: VoiceWindowRole): VoiceOutletRuntime {
  const [bridge] = React.useState<WbfmVoiceBridge | null>(() => readBridge());
  const [isOwner, setIsOwner] = React.useState(role === 'main');
  const [epoch, setEpoch] = React.useState(0);
  const isOwnerRef = React.useRef(role === 'main');
  const epochRef = React.useRef(0);

  const apply = React.useCallback(
    (state: VoiceOwnerSnapshot) => {
      // v7.71 U6-1：乱序/迟到的旧 epoch 快照不得覆盖新 owner 结果
      if (state.epoch < epochRef.current) return;
      epochRef.current = state.epoch;
      const owner = resolveVoiceOwner(role, state.ownerId, true);
      isOwnerRef.current = owner;
      setIsOwner(owner);
      setEpoch(state.epoch);
    },
    [role],
  );

  React.useEffect(() => {
    if (!bridge) {
      // 无桥（纯浏览器）：单窗即出口
      isOwnerRef.current = true;
      setIsOwner(true);
      return;
    }
    void bridge.getState().then(apply).catch((error: unknown) => {
      console.warn('[wbfm] 读取语音出口状态失败，按当前角色继续:', error);
    });
    return bridge.onOwner((event) => apply({ ownerId: event.ownerId, epoch: event.epoch }));
  }, [bridge, apply]);

  const claim = React.useCallback(
    async (reason: VoiceClaimReason): Promise<boolean> => {
      if (!bridge) {
        isOwnerRef.current = true;
        setIsOwner(true);
        return true;
      }
      try {
        const result = await bridge.claim({ requestId: nextRequestId(), reason });
        apply(result);
        return result.granted;
      } catch {
        return false;
      }
    },
    [bridge, apply],
  );

  const release = React.useCallback(async (): Promise<void> => {
    if (!bridge) return;
    try {
      await bridge.release({ requestId: nextRequestId(), epoch: epochRef.current });
    } catch {
      /* 已关闭/崩溃：主进程会兜底释放 */
    }
  }, [bridge]);

  // 卸载释放：私聊窗关闭时主进程另有兜底，这里只做快速让位
  React.useEffect(() => {
    if (!bridge) return;
    return () => {
      void bridge.release({ requestId: nextRequestId(), epoch: epochRef.current }).catch(() => {
        /* 卸载竞态：窗口已销毁时 IPC 会拒绝，主进程按 closed 兜底释放 */
      });
    };
  }, [bridge]);

  return { role, isOwner, epoch, isOwnerRef, claim, release };
}
