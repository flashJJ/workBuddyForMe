'use client';

import * as React from 'react';
import {
  resolveSceneLighting,
  type CameraPreset,
  type Scene,
  type StageLightingPreset,
} from '@wbfm/shared/schemas';

/** v6.0 M5：镜头预设 → 舞台画面缩放；桌宠画布内的镜头实现单独维护 */
export const CAMERA_ZOOM: Readonly<Record<CameraPreset, number>> = {
  wide: 1,
  medium: 1.12,
  close: 1.28,
  'over-shoulder': 1.16,
  follow: 1.2,
};

export interface StageDirectorState {
  /** 脚本 camera cue 声明的预设（null = 本场尚未声明，按 wide 生效） */
  camera: CameraPreset | null;
  cameraTarget: string | null;
  /** 场景声明灯光（`stage.lighting` 优先，否则按 ShowType 取默认） */
  sceneLighting: StageLightingPreset;
  /** 场景是否显式声明了灯光 */
  lightingExplicit: boolean;
  /** 调试覆盖；null = 跟随脚本 */
  cameraOverride: CameraPreset | null;
  lightingOverride: StageLightingPreset | null;
  /** 实际生效值 */
  effectiveCamera: CameraPreset;
  effectiveLighting: StageLightingPreset;
  /** 当前画面缩放（Ctrl+滚轮也会改它） */
  zoom: number;
  setCameraOverride: (preset: CameraPreset | null) => void;
  setLightingOverride: (preset: StageLightingPreset | null) => void;
  /** camera cue 驱动：记录声明值，未被覆盖时立即改画面 */
  applyCameraCue: (preset: CameraPreset, target: string | null) => void;
}

/**
 * v6.1 L5：镜头/灯光导演状态。
 *
 * 脚本声明值与调试覆盖值分开保存：覆盖期间后续 cue 只更新声明值、不改画面，
 * 点「跟随脚本」后回到最近一次声明的取景。
 */
export function useStageDirector(args: {
  enabled: boolean;
  scene: Scene | null;
  /** 换场/重播标识：变化时清掉覆盖 */
  resetKey: number;
  zoom: number;
  applyZoom: (zoom: number) => void;
  /** v6.2 M4：观众偏好（脚本未声明时生效；cue/覆盖优先） */
  preferredCamera?: CameraPreset | null;
  preferredLighting?: StageLightingPreset | null;
}): StageDirectorState {
  const { enabled, scene, resetKey, preferredCamera, preferredLighting, applyZoom } = args;
  const [camera, setCamera] = React.useState<{
    preset: CameraPreset;
    target: string | null;
  } | null>(null);
  const [sceneLighting, setSceneLighting] = React.useState<StageLightingPreset>('warm');
  const [lightingExplicit, setLightingExplicit] = React.useState(false);
  const [overrides, setOverrides] = React.useState<{
    camera: CameraPreset | null;
    lighting: StageLightingPreset | null;
  }>({ camera: null, lighting: null });

  // 换场/重播：回到脚本声明，清掉调试覆盖
  React.useEffect(() => {
    if (!enabled || !scene) return;
    setCamera(null);
    setSceneLighting(
      resolveSceneLighting(scene.showType ?? 'dialogue', scene.stage?.lighting, preferredLighting ?? null),
    );
    setLightingExplicit(Boolean(scene.stage?.lighting));
    setOverrides({ camera: null, lighting: null });
    // 观众偏好作为开场取景；脚本第一条 camera cue 会立即覆盖
    if (preferredCamera) applyZoom(CAMERA_ZOOM[preferredCamera]);
  }, [enabled, scene, resetKey, preferredCamera, preferredLighting, applyZoom]);

  const cameraRef = React.useRef(camera);
  cameraRef.current = camera;
  const overrideRef = React.useRef(overrides);
  overrideRef.current = overrides;
  const applyZoomRef = React.useRef(args.applyZoom);
  applyZoomRef.current = args.applyZoom;
  const preferenceRef = React.useRef(preferredCamera ?? null);
  preferenceRef.current = preferredCamera ?? null;

  /**
   * v6.2 收尾：`wide` 视为「默认机位」，观众偏好可替换；
   * 其余 preset（medium/close/over-shoulder/follow）视为导演明确取景，仍优先于偏好。
   * 这样模板开场的 `camera wide` 不会再让设置里的镜头偏好变成空设置。
   */
  const resolvePreset = React.useCallback((preset: CameraPreset | null): CameraPreset => {
    const explicit = preset && preset !== 'wide' ? preset : null;
    return explicit ?? preferenceRef.current ?? 'wide';
  }, []);

  const applyCameraCue = React.useCallback(
    (preset: CameraPreset, target: string | null) => {
      setCamera({ preset, target });
      // 覆盖期间不抢画面：脚本继续走，导演台保持手选取景
      if (!overrideRef.current.camera) applyZoomRef.current(CAMERA_ZOOM[resolvePreset(preset)]);
    },
    [resolvePreset],
  );

  const setCameraOverride = React.useCallback(
    (preset: CameraPreset | null) => {
      setOverrides((prev) => ({ ...prev, camera: preset }));
      const next = resolvePreset(preset ?? cameraRef.current?.preset ?? null);
      applyZoomRef.current(CAMERA_ZOOM[next]);
    },
    [resolvePreset],
  );

  const setLightingOverride = React.useCallback((preset: StageLightingPreset | null) => {
    setOverrides((prev) => ({ ...prev, lighting: preset }));
  }, []);

  return {
    camera: camera?.preset ?? null,
    cameraTarget: camera?.target ?? null,
    sceneLighting,
    lightingExplicit,
    cameraOverride: overrides.camera,
    lightingOverride: overrides.lighting,
    effectiveCamera: overrides.camera ?? resolvePreset(camera?.preset ?? null),
    effectiveLighting: overrides.lighting ?? sceneLighting,
    zoom: args.zoom,
    setCameraOverride,
    setLightingOverride,
    applyCameraCue,
  };
}
