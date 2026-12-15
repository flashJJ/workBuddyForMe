'use client';

import * as React from 'react';
import { isVrmAvatarId } from '@wbfm/shared/schemas';
import { getPetBridge } from '../../pet-bridge';

interface RigController {
  rig?: 'vrm0' | 'vrm1';
}

/** 把当前实际加载的模型 rig 上报给 desktop；不根据导入记录或模型 ID 猜 VRM 版本。 */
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
    report(null, modelId);
    if (!isVrmAvatarId(modelId)) {
      report('live2d', modelId);
      return () => report(null, modelId);
    }
    const rig = (controllerRef.current as RigController | null)?.rig ?? null;
    report(rig, modelId);
    return () => report(null, modelId);
  }, [modelId, readyTick, controllerRef, report]);
}
