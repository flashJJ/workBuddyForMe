'use client';

import * as React from 'react';
import type {
  MotionAsset,
  PetPerformanceReceipt,
  PetPerformanceRequest,
} from '@wbfm/shared/schemas';

/** U3-2：动作库预览请求只绑定 preview 门；不写 idleMotionId / 轮播配置。 */
export function motionPreviewRequestId(motionId: string, tick = Date.now()): string {
  const safe = motionId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'motion';
  return `mp-${tick.toString(36)}-${safe}`.slice(0, 64);
}

export function motionPreviewRequest(motion: MotionAsset, requestId: string): PetPerformanceRequest {
  return {
    requestId,
    command: {
      kind: 'motion',
      id: motion.canonicalId ?? `motion:${motion.fileRef}`,
      fadeMs: 200,
      loop: false,
      purpose: 'preview',
    },
  };
}

export interface MotionPreviewState {
  activeMotionId: string | null;
  canPreview: boolean;
  message: string | null;
  preview(motion: MotionAsset): Promise<void>;
  stopPreview(): Promise<void>;
}

/** 主窗通过 window.wbfm.pet 触发桌宠试播；无桌面桥/未打开桌宠时只给提示不报错。 */
export function useMotionPreview(): MotionPreviewState {
  const [active, setActive] = React.useState<{ motionId: string; requestId: string } | null>(null);
  const [message, setMessage] = React.useState<string | null>(null);
  const [canPreview, setCanPreview] = React.useState(false);
  const generation = React.useRef(0);
  const mountedRef = React.useRef(true);
  const activeRef = React.useRef<{ motionId: string; requestId: string } | null>(null);
  const cancelQueue = React.useRef<Promise<void>>(Promise.resolve());

  const bridge = React.useCallback(() => (
    typeof window === 'undefined' ? undefined : window.wbfm?.pet
  ), []);

  const queueCancel = React.useCallback((
    pet: { cancelDirective(requestId?: string): Promise<boolean> },
    requestId: string,
  ) => {
    cancelQueue.current = cancelQueue.current.then(async () => {
      try {
        await pet.cancelDirective(requestId);
      } catch (error) {
        console.warn('[MotionList] 取消上一次预览失败', error);
      }
    });
  }, []);

  React.useEffect(() => {
    mountedRef.current = true;
    setCanPreview(Boolean(bridge()));
    return () => { mountedRef.current = false; };
  }, [bridge]);

  const stopPreview = React.useCallback(async () => {
    const myGeneration = generation.current + 1;
    generation.current = myGeneration;
    const current = activeRef.current;
    activeRef.current = null;
    setActive(null);
    if (!current) return;
    try {
      await bridge()?.cancelDirective(current.requestId);
      if (generation.current !== myGeneration || !mountedRef.current) return;
      setMessage('已停止预览');
    } catch (error) {
      if (generation.current !== myGeneration || !mountedRef.current) return;
      console.warn('[MotionList] 停止动作预览失败', error);
      setMessage('停止预览请求失败');
    }
  }, [bridge]);

  const preview = React.useCallback(async (motion: MotionAsset) => {
    const pet = bridge();
    if (!pet) {
      setMessage('仅桌面端支持桌宠预览');
      return;
    }
    // 入口即分配代际：快速连点/卸载后迟到的 await 不能继续 perform 或覆盖消息。
    const myGeneration = generation.current + 1;
    generation.current = myGeneration;
    const isCurrent = () => generation.current === myGeneration && mountedRef.current;
    const previous = activeRef.current;
    if (previous) {
      activeRef.current = null;
      setActive(null);
      // 立刻排队取消上一请求：即使随后卸载/被新点击作废，旧动作也不会失去归属。
      queueCancel(pet, previous.requestId);
    }
    let open = false;
    try {
      open = await pet.isOpen();
    } catch (error) {
      if (!isCurrent()) return;
      console.warn('[MotionList] 读取桌宠窗口状态失败', error);
      setMessage('无法读取桌宠窗口状态');
      return;
    }
    if (!isCurrent()) return;
    if (!open) {
      setMessage('请先打开桌宠窗口再预览动作');
      return;
    }
    await cancelQueue.current;
    if (!isCurrent()) return;
    const requestId = motionPreviewRequestId(motion.id);
    const current = { motionId: motion.id, requestId };
    activeRef.current = current;
    setActive(current);
    setMessage(`正在预览：${motion.name}`);
    try {
      const receipt: PetPerformanceReceipt = await pet.perform(motionPreviewRequest(motion, requestId));
      if (!isCurrent()) return;
      if (activeRef.current?.requestId === requestId) {
        activeRef.current = null;
        setActive(null);
      }
      if (receipt.status === 'completed') {
        setMessage(`预览完成：${motion.name}`);
      } else if (receipt.status === 'aborted') {
        setMessage(receipt.reason === 'cancelled' ? '已停止预览' : `预览中止：${receipt.detail ?? receipt.reason ?? ''}`);
      } else {
        setMessage(`无法预览：${receipt.detail ?? receipt.reason ?? receipt.status}`);
      }
    } catch (error) {
      if (!isCurrent()) return;
      if (activeRef.current?.requestId === requestId) {
        activeRef.current = null;
        setActive(null);
      }
      setMessage(`预览失败：${error instanceof Error ? error.message : '未知错误'}`);
    }
  }, [bridge, queueCancel]);

  React.useEffect(() => () => {
    mountedRef.current = false;
    generation.current += 1;
    const current = activeRef.current;
    activeRef.current = null;
    if (!current) return;
    void bridge()?.cancelDirective(current.requestId).catch((error) => {
      console.warn('[MotionList] 卸载时停止预览失败', error);
    });
  }, [bridge]);

  return {
    activeMotionId: active?.motionId ?? null,
    canPreview,
    message,
    preview,
    stopPreview,
  };
}
