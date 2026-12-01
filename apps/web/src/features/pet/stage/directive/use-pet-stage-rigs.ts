'use client';

import * as React from 'react';
import {
  cameraRigFor,
  lightingRigFor,
  type CameraPreset,
  type CameraRigView,
  type StageLightingPreset,
  type StageLightingRig,
} from '@wbfm/shared/schemas';

export interface PetStageRigs {
  cameraRig: CameraRigView | null;
  lightingRig: StageLightingRig | null;
  setCameraPreset(preset: CameraPreset): void;
  setLightingPreset(preset: StageLightingPreset): void;
}

/**
 * v6.3 M2：桌宠单窗的机位 / 灯光状态。
 *
 * 只保存 preset；rig 由 shared 表推导，画布与表演指令共用同一份状态。
 * 切换即时生效（M2 不做缓动），直到下一次指令才改变。
 */
export function usePetStageRigs(): PetStageRigs {
  const [camera, setCamera] = React.useState<CameraPreset | null>(null);
  const [lighting, setLighting] = React.useState<StageLightingPreset | null>(null);
  const cameraRig = React.useMemo(() => (camera ? cameraRigFor(camera) : null), [camera]);
  const lightingRig = React.useMemo(
    () => (lighting ? lightingRigFor(lighting) : null),
    [lighting],
  );
  const setCameraPreset = React.useCallback((preset: CameraPreset) => setCamera(preset), []);
  const setLightingPreset = React.useCallback(
    (preset: StageLightingPreset) => setLighting(preset),
    [],
  );
  return { cameraRig, lightingRig, setCameraPreset, setLightingPreset };
}
