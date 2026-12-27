'use client';

import * as React from 'react';
import type { PetVoiceState } from '@wbfm/shared/pet';
import {
  DEFAULT_DO_NOT_DISTURB,
  isDoNotDisturbHour,
  isVrmAvatarId,
  type MotionMood,
} from '@wbfm/shared/schemas';
import { useSettings, useSettingsSync } from '@/lib/hooks/provider';
import { useVoiceSettings } from '@/features/voice';
import {
  useAvatarChibi,
  useGeneratedScripts,
  usePropContent,
  useSceneContent,
  type Live2dController,
} from '@/features/avatar';
import { createPerformanceSessionRuntime } from '@/features/stage/session';
import { getPetBridge } from '../../pet-bridge';
import { usePetSize } from '../settings/use-pet-size';
import { usePetBackgroundHit } from '../settings/use-pet-background-hit';
import { usePetFrameMode } from '../use-pet-frame-mode';
import { usePetSleep } from '../use-pet-sleep';
import { usePetRigReport } from '../presence/use-pet-rig-report';
import { usePetRoamingMotion } from '../roaming/use-pet-roaming-motion';
import { usePetWindowAnchor } from '../window-anchor/use-pet-window-anchor';
import { usePetRoamingConfig } from '../roaming/use-pet-roaming-config';
import { useExternalAttentionTarget } from '../spatial/use-external-attention-target';
import { useDevAttentionTarget } from '../spatial/use-dev-attention-target';
import { reportPetUiRect, usePetHitProxy } from '../hit-proxy';
import { usePetContentBox } from '../content-box';
import { usePetStageRigs } from '../directive/use-pet-stage-rigs';
import { usePetPropDebug } from '../debug/use-pet-prop-debug';
import { usePetComfort } from '../presence';
import { useCurrentHour } from '../interaction/use-preemption';

interface PetStageFoundationProps {
  modelId: string;
  voiceState: PetVoiceState;
  relationshipLevel: number;
  mood: MotionMood;
}

/**
 * v7.35 M2：从 PetStage 纯搬运外迁的基础接线（设置/桥/控制权/尺寸/舞台机位/
 * 帧率与睡眠/注意力外部源/生成脚本内容/气泡命中回调/勿扰口径）。不自持 UI 状态。
 */
export function usePetStageFoundation({
  modelId,
  voiceState,
  relationshipLevel,
  mood,
}: PetStageFoundationProps) {
  const settingsQuery = useSettings(); const settings = settingsQuery.data;
  // v6.9.2：场景道具开关在语音设置（presence 分组），由道具层按行为绑定读取
  const { settings: voiceSettings } = useVoiceSettings();
  const petSize = usePetSize();
  const chibi = useAvatarChibi();
  // v6.3 M2：机位/灯光 preset 状态（桌宠单窗）
  const stageRigs = usePetStageRigs();
  // 主窗保存设置后立即拉取新值：勿扰/互动短句等开关不再需要重开桌宠才生效
  useSettingsSync();
  const comfort = usePetComfort();
  const quiet = comfort.quiet;
  const bridge = getPetBridge();
  const controllerRef = React.useRef<Live2dController | null>(null); usePetPropDebug(controllerRef);
  const getAttentionView = React.useCallback(() =>
    (controllerRef.current as Live2dController & { attentionView?: unknown } | null)?.attentionView ?? null, []);
  const petSessionRef = React.useRef<ReturnType<typeof createPerformanceSessionRuntime> | null>(null);
  if (!petSessionRef.current) {
    petSessionRef.current = createPerformanceSessionRuntime({ scope: 'pet' });
  }
  const petSession = petSessionRef.current;
  // v3.0 P0：帧率档位 + 模型命中轮廓上报；P1：10min 无交互入睡
  // v5.7：打字期间保持清醒（睡眠/背对都让位给「用户在场」）
  const typingActiveRef = React.useRef(false);
  const frameMode = usePetFrameMode(voiceState);
  const sleep = usePetSleep(voiceState, typingActiveRef, voiceSettings?.petRoamingEnabled === true); const sleeping = sleep.sleeping;
  const externalAttentionTarget = useExternalAttentionTarget(modelId);
  const devAttentionTarget = useDevAttentionTarget();
  const [rigReady, setRigReady] = React.useState<{ modelId: string; tick: number } | null>(null);
  const rigReadyTick = rigReady && rigReady.modelId === modelId ? rigReady.tick : 0;
  const directiveReady = settingsQuery.status !== 'pending' && (!isVrmAvatarId(modelId) || rigReadyTick > 0);
  usePetRigReport(modelId, controllerRef, rigReadyTick);
  usePetRoamingMotion(controllerRef, modelId, directiveReady);
  usePetWindowAnchor(controllerRef, modelId, directiveReady);
  usePetRoamingConfig();
  const hitProxyOnModelRect = usePetHitProxy(bridge);
  const contentBox = usePetContentBox(bridge, hitProxyOnModelRect);
  const { pseudoRect, onModelRect } = contentBox;
  usePetBackgroundHit(bridge, pseudoRect);
  const scriptReady = isVrmAvatarId(modelId); const generated = useGeneratedScripts(scriptReady); const scenePacks = useSceneContent(scriptReady); const propContent = usePropContent();
  const runGeneration = generated.generate;
  const onScriptPanelRect = React.useCallback((rect: { x: number; y: number; width: number; height: number } | null) => reportPetUiRect('script-panel', rect, bridge), [bridge]); const onMotionMenuRect = React.useCallback((rect: { x: number; y: number; width: number; height: number } | null) => reportPetUiRect('motion-menu', rect, bridge), [bridge]);
  const onProposalRect = React.useCallback((rect: { x: number; y: number; width: number; height: number } | null) => reportPetUiRect('interaction-proposal', rect, bridge), [bridge]);
  // 互动短句开关（缺省开）；关闭后摸头只保留弹性/表情，久别不迎接
  const linesEnabled = settings?.interactionLinesEnabled !== false && !quiet;
  const emotionEnabled = settings?.emotionEnabled !== false;
  // v2.2 勿扰时段（缺省开、23:00–06:00）；关闭后任何时段都可交互
  const dndEnabled = settings?.doNotDisturbEnabled !== false;
  const dndStartHour = settings?.doNotDisturbStartHour ?? DEFAULT_DO_NOT_DISTURB.startHour;
  const dndEndHour = settings?.doNotDisturbEndHour ?? DEFAULT_DO_NOT_DISTURB.endHour;
  const currentHour = useCurrentHour();
  const inDnd = isDoNotDisturbHour(currentHour, {
    enabled: dndEnabled,
    startHour: dndStartHour,
    endHour: dndEndHour,
  });

  return {
    modelId, voiceState, relationshipLevel, mood,
    settingsQuery, settings, voiceSettings, petSize, chibi, stageRigs, quiet,
    bridge, controllerRef, getAttentionView, petSession, typingActiveRef, frameMode, sleep, sleeping,
    externalAttentionTarget, devAttentionTarget, setRigReady, directiveReady,
    pseudoRect, onModelRect, scriptReady, generated, runGeneration, scenePacks, propContent,
    onScriptPanelRect, onMotionMenuRect, onProposalRect,
    linesEnabled, emotionEnabled, dndEnabled, dndStartHour, dndEndHour, inDnd,
  };
}

export type PetStageFoundation = ReturnType<typeof usePetStageFoundation>;
