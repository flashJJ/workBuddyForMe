'use client';

import * as React from 'react';
import { isVrmAvatarId } from '@wbfm/shared/schemas';
import { getPetBridge } from '../../pet-bridge';

interface RigController {
  rig?: 'vrm0' | 'vrm1';
}

const RETRY_MS = 500;
const RETRY_LIMIT = 20;

function readRig(controllerRef: React.MutableRefObject<unknown>) {
  return (controllerRef.current as RigController | null)?.rig ?? null;
}

/** 把当前实际加载模型的 rig 上报给 desktop；不根据导入记录或模型 ID 猜版本。 */
export function usePetRigReport(
  modelId: string,
  controllerRef: React.MutableRefObject<unknown>,
  readyTick: number,
): void {
  const report = React.useCallback((
    rig: 'vrm0' | 'vrm1' | 'live2d' | null,
    id: string,
  ) => {
    getPetBridge()?.reportRig?.(rig, id);
  }, []);

  React.useEffect(() => {
    if (!isVrmAvatarId(modelId)) {
      report('live2d', modelId);
      return () => report(null, modelId);
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let attempts = 0;

    const publish = () => {
      if (cancelled) return;
      const rig = readRig(controllerRef);
      report(rig, modelId);
      // onReady 与外部 controller ref 的提交存在时序窗口；有限重试覆盖漏触发，
      // 读到值即停止，不让常驻轮询或旧模型消息持续存在。
      if (!rig && attempts < RETRY_LIMIT) {
        attempts += 1;
        timer = setTimeout(publish, RETRY_MS);
      }
    };
    publish();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      report(null, modelId);
    };
  }, [modelId, readyTick, controllerRef, report]);
}
