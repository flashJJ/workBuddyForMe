'use client';

import * as React from 'react';
import { STAGE_METERS_PER_RATIO, cameraRigFor, lightingRigFor } from '@wbfm/shared/schemas';
import type {
  CameraRigView,
  StageCastMember,
  StageLightingRig,
  StageSlot,
} from '@wbfm/shared/schemas';
import type { StageMode } from '../stage-runtime/use-stage-controller';
import type { StageScriptPlayer } from '../script/use-stage-script';
import {
  localizeStageProps,
  pickStagePropOwner,
  type StagePropPlanItem,
} from './script-prop-plan';

export interface ScriptStageView {
  /** v6.2 M1：按镜头 preset 下发运镜 rig（特写/过肩只作用于目标席） */
  cameraRigForSlot: (slot: StageSlot) => CameraRigView | null;
  /** v6.2 M2：按导演台生效灯光下发场景灯 rig */
  lightingRig: StageLightingRig | null;
  /** v6.2 M3：共享道具渲染席位与本地化落点 */
  stagePropOwner: StageSlot | null;
  sharedProps: readonly StagePropPlanItem[] | undefined;
}

/** 舞台脚本的渲染 rig 汇总：镜头 / 灯光 / 共享道具（只服务 stage-root 装配） */
export function useScriptStageView(
  mode: StageMode,
  script: StageScriptPlayer,
  cast: readonly StageCastMember[],
): ScriptStageView {
  const scriptCamera =
    mode === 'script' && !script.ended ? script.director.effectiveCamera : null;
  const cameraTarget = script.director.cameraTarget;
  const cameraRigForSlot = (slot: StageSlot): CameraRigView | null => {
    if (!scriptCamera) return null;
    if (!cameraTarget || cameraTarget === slot) return cameraRigFor(scriptCamera);
    const fallback =
      scriptCamera === 'close' || scriptCamera === 'over-shoulder' ? 'wide' : scriptCamera;
    return cameraRigFor(fallback);
  };

  const stagePropOwner = React.useMemo(
    () => (mode === 'script' ? pickStagePropOwner(cast) : null),
    [mode, cast],
  );
  // v6.2 收尾：共享道具渲染在 owner 席位的画布里，画布会随 move cue 移动；
  // 用该席当前站位做原点换算，桌/杯才不会跟着人平移。
  const ownerMetersX = React.useMemo(() => {
    if (!stagePropOwner) return null;
    const position = script.positions[stagePropOwner];
    return position ? (position.x - 0.5) * STAGE_METERS_PER_RATIO : null;
  }, [stagePropOwner, script.positions]);
  const sharedProps = React.useMemo(
    () =>
      mode === 'script'
        ? localizeStageProps(script.stageProps, stagePropOwner, ownerMetersX)
        : undefined,
    [mode, script.stageProps, stagePropOwner, ownerMetersX],
  );

  return {
    cameraRigForSlot,
    lightingRig: mode === 'script' ? lightingRigFor(script.lighting) : null,
    stagePropOwner,
    sharedProps,
  };
}
