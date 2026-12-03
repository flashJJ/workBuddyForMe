'use client';

import * as React from 'react';
import type { PetWorkBase } from '@wbfm/shared';
import type { PetPresenceState } from '@wbfm/shared/pet';
import { useVoiceSettings } from '@/features/voice';
import { sceneSetIdForBehavior } from '@/features/avatar';
import { getPetBridge } from '../../pet-bridge';

export interface PetPresenceOptions {
  /** 工作信号基础态；thinking/working/waiting 会驱动对应行为 */
  workState: PetWorkBase;
  /** 是否允许 presence 表演（语音空闲、未睡、非勿扰） */
  canPlay: boolean;
  /** 剧本/场戏是否正在播放；播放期间 presence 不得抢占 */
  isScriptPlaying?: () => boolean;
  /** 播放内置行为；Live2D 无 playBehavior 时静默跳过 */
  playBehavior: (id: string) => void;
  /** v6.8：行为带场景组时整组显示；不传表示不挂场景 */
  showScene?: (id: string) => void;
  /** v6.8：收起当前场景组 */
  hideScene?: () => void;
}

function behaviorFor(workState: PetWorkBase, state: PetPresenceState, typing: boolean): string {
  if (state === 'away') return 'behavior.idle';
  // v5.7：连续输入时用伏案行为，让「打字节奏」有可见反馈
  if (typing && workState === 'idle') return 'behavior.work-focus';
  switch (workState) {
    case 'thinking':
      return 'behavior.chin-rest';
    case 'working':
      return 'behavior.work-focus';
    case 'waiting':
      return 'behavior.hands-on-hips';
    case 'error':
      return 'behavior.scold-fat';
    case 'success':
      return 'behavior.bow';
    default:
      return 'behavior.idle';
  }
}

export interface PetPresenceResult {
  state: PetPresenceState;
  /** v5.7：连续输入中（用于行为切换与 E2E 观测） */
  typing: boolean;
}

/**
 * v5.6 在场 hook：
 * - 订阅主进程 `pet:presence`；
 * - 将 settings 中的开关/灵敏度上报主进程；
 * - 按工作基础态播放内置行为（思考/伏案/等待/炸毛/鞠躬）；
 * - 不打断剧本/语音/坐姿：由 canPlay 与动效优先级共同约束。
 */
export function usePetPresence(options: PetPresenceOptions): PetPresenceResult {
  const bridge = React.useMemo(() => getPetBridge(), []);
  const { settings } = useVoiceSettings();
  const enabled = settings?.petPresenceEnabled === true;
  const sensitivity = settings?.petPresenceSensitivity ?? 'balanced';
  const typingEnabled = settings?.petTypingEnabled === true;
  // v6.8：默认开启；设置里显式关闭后不再挂工作态场景
  const scenePropsEnabled = settings?.petScenePropsEnabled !== false;
  const privacyMode = settings?.petPrivacyMode ?? 'off';
  const privacyOff = privacyMode === 'off';
  const [state, setState] = React.useState<PetPresenceState>('away');
  const [typing, setTyping] = React.useState(false);
  const lastBehaviorRef = React.useRef<string | null>(null);
  const lastSceneRef = React.useRef<string | null>(null);
  const scriptPlayingRef = React.useRef(options.isScriptPlaying);
  scriptPlayingRef.current = options.isScriptPlaying;
  const { workState, canPlay, playBehavior, showScene, hideScene } = options;

  React.useEffect(() => {
    if (!bridge) return;
    return bridge.onPresence((event) => {
      if (event?.state) setState(event.state);
      setTyping(event?.typing === true);
    });
  }, [bridge]);

  React.useEffect(() => {
    if (!bridge) return;
    bridge.reportPresenceConfig({ enabled, sensitivity, typingEnabled });
  }, [bridge, enabled, sensitivity, typingEnabled]);

  React.useEffect(() => {
    if (!bridge) return;
    bridge.reportPrivacy(privacyMode);
  }, [bridge, privacyMode]);

  const workBusy =
    workState === 'thinking' || workState === 'working' || workState === 'waiting';
  const effective: PetPresenceState = workBusy && state === 'active' ? 'working' : state;

  React.useEffect(() => {
    const scriptPlaying = scriptPlayingRef.current?.() === true;
    if (!enabled || !canPlay || !privacyOff || scriptPlaying) {
      // 剧本/语音/睡眠/勿扰期间不得用 idle 抢占；只有确实由 presence 接管过才回 idle
      if (lastSceneRef.current) {
        hideScene?.();
        lastSceneRef.current = null;
      }
      if (lastBehaviorRef.current && !scriptPlaying) {
        playBehavior('behavior.idle');
        lastBehaviorRef.current = null;
      }
      return;
    }
    const nextBehavior = behaviorFor(workState, effective, typing);
    // v6.8：行为切换时先同步场景组，再切行为，避免桌面晚一帧出现
    const nextScene = scenePropsEnabled ? sceneSetIdForBehavior(nextBehavior) : null;
    if (lastSceneRef.current && lastSceneRef.current !== nextScene) {
      hideScene?.();
      lastSceneRef.current = null;
    }
    if (nextScene && lastSceneRef.current !== nextScene) {
      showScene?.(nextScene);
      lastSceneRef.current = nextScene;
    }
    if (nextBehavior === lastBehaviorRef.current) return;
    playBehavior(nextBehavior);
    lastBehaviorRef.current = nextBehavior;
  }, [effective, enabled, canPlay, playBehavior, privacyOff, workState, typing, showScene, hideScene, scenePropsEnabled]);

  React.useEffect(
    () => () => {
      if (lastSceneRef.current) hideScene?.();
    },
    [hideScene],
  );

  return { state: effective, typing };
}
