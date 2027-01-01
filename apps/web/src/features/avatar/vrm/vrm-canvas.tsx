'use client';

import * as React from 'react';
import {
  parseVrmAvatarId,
  DEFAULT_MOTION_MOOD,
  type CameraRigView,
  type StageLightingRig,
} from '@wbfm/shared/schemas';
import { useI18n } from '@/lib/i18n/use-i18n';
import type { AvatarScreenRect } from '../performance/screen-rect';
import { createVrmSession, type VrmSession } from './session/vrm-session';
import type { VrmOutfitId } from './session/vrm-outfit';
import { VrmController } from './vrm-controller';
import { DEFAULT_MOTION_CONTENT, type MotionContent } from '../animation';
import { useMotionContent } from '../animation/content/use-motion-content';
import { usePropContent } from './props/use-prop-content';
import type { PropRegistry } from './props/prop-manifest';
import { useVrmAttention } from './session/use-vrm-attention'; import { syncAttentionController } from './session/attention-controller-sync'; import { useClearDevAttentionOnModelChange as useClearDevAttention } from '../performance/attention';
import {
  handleVrmCanvasClick,
  VrmCanvasStatusOverlay,
  type VrmCanvasProps,
} from '../ui/vrm-canvas-interaction';

export type { VrmControllerLike } from './vrm-controller';
export type { VrmCanvasProps } from '../ui/vrm-canvas-interaction';
export type { VRM } from '@pixiv/three-vrm';

/**
 * VRM 画布（v3.0 P4：薄包装）。
 *
 * 渲染运行时全部交给 VrmSession：renderer/scene/相机/rAF 只建一次，
 * modelId 变化只触发 `loadModel` 热替换，不销毁 canvas，因此换模型不闪黑帧。
 */
export function VrmCanvas({
  modelId,
  speaking = false,
  listening = false,
  getLevel,
  expression = null,
  expressionIntensity = 2,
  stageFacing = 0,
  controllerRef,
  interactive = false,
  onHeadTouch,
  mood = DEFAULT_MOTION_MOOD,
  relationshipLevel = 0,
  frameMode = 'idle',
  sleeping = false,
  faceAway = false,
  attentionTarget = null,
  attentionEnabled = false,
  resolveAttentionScreen,
  petSize,
  cameraRig = null,
  lightingRig = null,
  outfit = null,
  chibi = false,
  motionProfile = 'default',
  scenePropsEnabled = true,
  onModelRect,
  onFrame,
  onReady,
  onError,
  className,
  style,
  'data-testid': testId,
}: VrmCanvasProps) {
  const { t } = useI18n();
  const { content: motionContent, ready: contentReady } = useMotionContent();
  const { props: propRegistry } = usePropContent();
  const motionContentRef = React.useRef<MotionContent>(DEFAULT_MOTION_CONTENT);
  const propRegistryRef = React.useRef<PropRegistry>(propRegistry);
  const hostRef = React.useRef<HTMLDivElement | null>(null);
  const sessionRef = React.useRef<VrmSession | null>(null);
  const petSizeRef = React.useRef<'xxs' | 'xs' | 'sm' | 'md' | 'lg'>(petSize ?? 'md');
  const cameraRigRef = React.useRef<CameraRigView | null>(cameraRig);
  const lightingRigRef = React.useRef<StageLightingRig | null>(lightingRig);
  const outfitRef = React.useRef<VrmOutfitId | null>(outfit);
  const petModeRef = React.useRef(petSize !== undefined);
  const scenePropsRef = React.useRef(scenePropsEnabled);
  const chibiRef = React.useRef(chibi);
  const builtinIdleRef = React.useRef(motionProfile === 'stage');
  const controllerRefInternal = React.useRef<VrmController | null>(null);
  const externalControllerRef = React.useRef(controllerRef);
  const speakingRef = React.useRef(speaking);
  const listeningRef = React.useRef(listening);
  const getLevelRef = React.useRef(getLevel);
  const expressionRef = React.useRef(expression);
  const expressionIntensityRef = React.useRef(expressionIntensity);
  const stageFacingRef = React.useRef(stageFacing);
  const moodRef = React.useRef(mood);
  const relationshipLevelRef = React.useRef(relationshipLevel);
  const frameModeRef = React.useRef(frameMode);
  const sleepingRef = React.useRef(sleeping);
  const faceAwayRef = React.useRef(faceAway);
  const attentionRef = useVrmAttention(controllerRefInternal, { target: attentionEnabled ? attentionTarget : null, resolver: resolveAttentionScreen });
  const onModelRectRef = React.useRef(onModelRect);
  const modelRectRef = React.useRef<AvatarScreenRect | null>(null); const onHeadTouchRef = React.useRef(onHeadTouch);
  const onFrameRef = React.useRef(onFrame);
  const onReadyRef = React.useRef(onReady);
  const onErrorRef = React.useRef(onError);
  const [ready, setReady] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => { speakingRef.current = speaking; }, [speaking]); React.useEffect(() => { listeningRef.current = listening; }, [listening]);
  React.useEffect(() => { motionContentRef.current = motionContent; }, [motionContent]);
  React.useEffect(() => { propRegistryRef.current = propRegistry; }, [propRegistry]);
  React.useEffect(() => { getLevelRef.current = getLevel; }, [getLevel]);
  // 表情按 prop 变化下发：不能每帧写回基线，否则事件演出会被立刻覆盖
  React.useEffect(() => {
    expressionRef.current = expression;
    expressionIntensityRef.current = expressionIntensity;
    if (expression) {
      controllerRefInternal.current?.setExpression(expression, expressionIntensity);
    }
  }, [expression, expressionIntensity]);
  React.useEffect(() => { stageFacingRef.current = stageFacing; controllerRefInternal.current?.setStageFacing(stageFacing); }, [stageFacing]);
  React.useEffect(() => { moodRef.current = mood; }, [mood]);
  React.useEffect(() => { relationshipLevelRef.current = relationshipLevel; }, [relationshipLevel]); React.useEffect(() => { frameModeRef.current = frameMode; }, [frameMode]);
  React.useEffect(() => { sleepingRef.current = sleeping; }, [sleeping]);
  React.useEffect(() => { onModelRectRef.current = onModelRect; onHeadTouchRef.current = onHeadTouch; }, [onModelRect, onHeadTouch]);
  React.useEffect(() => { onReadyRef.current = onReady; }, [onReady]);
  React.useEffect(() => { onErrorRef.current = onError; }, [onError]);
  // v6.9.2：场景道具开关（每帧由会话读取，切换后下一帧生效）
  React.useEffect(() => { scenePropsRef.current = scenePropsEnabled; }, [scenePropsEnabled]);
  // 桌宠大小切换：比例变化不改变容器尺寸，需要主动重 fit 一次
  React.useEffect(() => {
    petSizeRef.current = petSize ?? 'md';
    petModeRef.current = petSize !== undefined;
    sessionRef.current?.refit();
  }, [petSize]);
  // v6.2 M1：舞台镜头切换只重取景，不改容器尺寸
  React.useEffect(() => {
    cameraRigRef.current = cameraRig ?? null;
    sessionRef.current?.refit();
  }, [cameraRig]);
  // v6.2 M2：灯光 rig 只更新场景灯，不触发取景
  React.useEffect(() => {
    lightingRigRef.current = lightingRig ?? null;
    sessionRef.current?.setLightingRig(lightingRig ?? null);
  }, [lightingRig]);
  // v6.2 M4：衣橱贴图切换（加载后与默认服装互切）
  React.useEffect(() => {
    outfitRef.current = outfit ?? null;
    sessionRef.current?.setOutfit(outfit ?? null);
  }, [outfit]);
  // Q 版：改写骨架缩放后重取景；脚底贴地由 session 的 onFit 统一修正
  React.useEffect(() => {
    chibiRef.current = chibi;
    controllerRefInternal.current?.setChibi(chibi);
    sessionRef.current?.refit();
  }, [chibi]);
  onFrameRef.current = onFrame;

  React.useEffect(() => {
    builtinIdleRef.current = motionProfile === 'stage';
  }, [motionProfile]);

  React.useEffect(() => {
    controllerRefInternal.current?.setSleeping(sleeping);
  }, [sleeping]);

  React.useEffect(() => { faceAwayRef.current = faceAway; controllerRefInternal.current?.setFaceAway(faceAway); }, [faceAway]);
  const fileRef = parseVrmAvatarId(modelId);

  // 运行时只建一次：换模型走下面的 loadModel，不重建 renderer/canvas
  React.useEffect(() => {
    if (!contentReady) return;
    const host = hostRef.current;
    if (!host) return;
    const session = createVrmSession({
      host,
      getPetSize: () => petSizeRef.current,
      isPet: () => petModeRef.current,
      getCameraRig: () => cameraRigRef.current,
      getRuntime: () => ({
        speaking: speakingRef.current,
        listening: listeningRef.current,
        level: () => getLevelRef.current?.() ?? 0,
        mood: moodRef.current,
        relationshipLevel: relationshipLevelRef.current,
        frameMode: frameModeRef.current,
        sleeping: sleepingRef.current,
        faceAway: faceAwayRef.current,
        expression: expressionRef.current,
        expressionIntensity: expressionIntensityRef.current,
        stageFacing: stageFacingRef.current,
        chibi: chibiRef.current,
        builtinIdleOnly: builtinIdleRef.current,
        motionContent: motionContentRef.current,
        propRegistry: propRegistryRef.current,
        scenePropsEnabled: scenePropsRef.current,
      }),
      onController: (controller) => {
        controllerRefInternal.current = controller;
        if (controller) syncAttentionController(controller, attentionRef.current);
        const external = externalControllerRef.current;
        if (external) external.current = controller;
      },
      onReady: (value) => {
        setReady(value);
        if (value) onReadyRef.current?.();
      },
      onError: (message) => {
        setError(message);
        if (message) onErrorRef.current?.(message);
      },
      onModelRect: (rect) => { modelRectRef.current = rect; onModelRectRef.current?.(rect); },
      onFrame: (dtMs) => onFrameRef.current?.(dtMs),
    });
    sessionRef.current = session;
    // 会话首次创建时把当前灯光 rig / 衣橱贴图补上（effect 只在 prop 变化时跑）
    session.setLightingRig(lightingRigRef.current);
    session.setOutfit(outfitRef.current);
    // 尺寸同步（renderer/canvas/camera.aspect）+ 首帧取景；只 refit 会让 canvas 停在默认 300×150
    const observer = new ResizeObserver(() => session.resize());
    observer.observe(host);
    session.resize();
    return () => {
      observer.disconnect();
      sessionRef.current = null;
      session.dispose();
    };
  }, [contentReady, attentionRef]);

  useClearDevAttention(fileRef, contentReady);
  React.useEffect(() => {
    if (!contentReady || !fileRef) return;
    void sessionRef.current?.loadModel(fileRef);
  }, [fileRef, contentReady]);

  const pointerEnabled = interactive || Boolean(onHeadTouch);
  return (
    <div className={`relative h-full w-full ${pointerEnabled ? 'cursor-pointer' : 'pointer-events-none'}`} onClick={pointerEnabled ? (event) => handleVrmCanvasClick(event, { modelRect: modelRectRef.current, controller: controllerRefInternal.current, onHeadTouch: onHeadTouchRef.current }) : undefined}>
      <div
        ref={hostRef}
        className={className ? `h-full w-full ${className}` : 'h-full w-full'}
        style={style}
        data-testid={testId}
      />
      <VrmCanvasStatusOverlay ready={ready} error={error} loadingText={t('avatar.stage.loading')} />
    </div>
  );
}
