'use client';

import * as React from 'react';
import { useHandsfreeVoice, useVoicePlayback, useVoiceSettings } from '@/features/voice/runtime';
import type { VoiceAudioFrame } from '@/features/voice/runtime';
import { useSettings } from '@/lib/hooks/provider';
import { useSelfOverview } from '@/features/self';
import type { NotifyPayload, WbfmNotifyBridge } from '@wbfm/shared/notify';
import { useProactiveChat, type ProactiveBubble } from './use-proactive-chat';
import { useChatSession, type ChatSession } from './use-chat-session';
import { useChatPetRelay } from '@/features/pet/bridge';

interface CompanionArgs {
  assistantId: string;
  conversationId: string | null;
  onConversationCreated: (id: string) => void;
  hasChatModel: boolean;
  /**
   * v6.4 M1：独立私聊窗先静音（TTS/ASR/主动搭话全部不启动），
   * 避免与主窗双声抢麦；M2 VoiceOutletBroker 落地后由 owner 仲裁替代。
   */
  suppressVoice?: boolean;
}

export interface VoiceCompanion {
  /** 语音设置与模型状态（设置面板/麦克风门控复用） */
  voiceSettings: ReturnType<typeof useVoiceSettings>['settings'];
  voiceModelStatus: ReturnType<typeof useVoiceSettings>['modelStatus'];
  ttsEnabled: boolean;
  handleTtsToggle: (next: boolean) => void;
  session: ChatSession;
  playback: ReturnType<typeof useVoicePlayback>;
  handsfree: ReturnType<typeof useHandsfreeVoice>;
  petOpen: boolean;
  proactiveBubble: ProactiveBubble | null;
  dismissProactive: () => void;
}

/**
 * 对话页语音伴侣接线聚合（M1 TTS / M4 VAD / M4 桌宠 / F8 主动说话）：
 * 主窗是唯一音频与 SSE 出口，桌宠为瘦终端；主动轮复用同一语音通道。
 * 顺序约束：playback → voiceBridge → session → handsfree → proactive → pet relay。
 */
export function useChatVoiceCompanion({
  assistantId,
  conversationId,
  onConversationCreated,
  hasChatModel,
  suppressVoice = false,
}: CompanionArgs): VoiceCompanion {
  const { settings: voiceSettings, modelStatus: voiceModelStatus, update: updateVoiceSettings } =
    useVoiceSettings();
  // v5.9：主动发起接系统通知（默认关闭；跟随 selfInitiativeEnabled）
  // v5.10 接缝：自我记忆关闭时后端 claim 恒为 disabled，通知通道不必武装
  const { data: appSettings } = useSettings();
  const notifyEnabled =
    appSettings?.selfInitiativeEnabled === true && appSettings?.selfMemoryEnabled !== false;
  const { data: selfOverview } = useSelfOverview({ enabled: notifyEnabled });
  const notifyBridge = React.useMemo<WbfmNotifyBridge | null>(() => {
    if (typeof window === 'undefined') return null;
    return (window as { wbfm?: { notify?: WbfmNotifyBridge } }).wbfm?.notify ?? null;
  }, []);
  const notify = React.useCallback(
    (payload: NotifyPayload) => {
      void notifyBridge?.show(payload)?.catch?.(() => {});
    },
    [notifyBridge],
  );
  const playback = useVoicePlayback();
  const [ttsEnabled, setTtsEnabled] = React.useState(false);
  React.useEffect(() => {
    if (voiceSettings) setTtsEnabled(voiceSettings.ttsEnabled);
  }, [voiceSettings]);

  const handleTtsToggle = React.useCallback(
    (next: boolean) => {
      setTtsEnabled(next);
      void updateVoiceSettings({ ttsEnabled: next });
    },
    [updateVoiceSettings],
  );

  // 桌宠音频帧中继回调用 ref 持有最新引用，供稳定的 voiceBridge 闭包读取
  const petRelayRef = React.useRef<(frame: VoiceAudioFrame) => void>(() => {});
  // v5.6：桌宠安静模式临时抑制自动朗读与主动搭话，不改变用户的 ttsEnabled 偏好
  const quiet = voiceSettings?.petQuietMode === true;
  const effectiveTtsEnabled = ttsEnabled && !quiet && !suppressVoice;
  // 依赖只取稳定的 useCallback 引用（playback 对象每渲染新建，不能整体进 deps，
  // 否则流式 delta 每帧重建 voiceBridge → session/handsfree 回调链全部失效重订阅）
  const voiceBridge = React.useMemo(
    () => ({
      ttsEnabled: effectiveTtsEnabled,
      onAudio: (frame: VoiceAudioFrame) => {
        // v6.4 M1：私聊窗直接丢帧（服务端已不合成，这里兜底旧帧/竞态）
        if (suppressVoice) return;
        playback.enqueue(frame);
        petRelayRef.current(frame);
      },
      cancelPlayback: playback.cancel,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [effectiveTtsEnabled, suppressVoice, playback.enqueue, playback.cancel],
  );

  const session = useChatSession(assistantId, conversationId, onConversationCreated, voiceBridge);

  const handsfree = useHandsfreeVoice({
    asrReady: !!voiceModelStatus?.asrReady,
    canArm: !suppressVoice && !!voiceSettings?.asrEnabled && voiceSettings.inputMode === 'vad',
    sensitivity: voiceSettings?.vadSensitivity ?? 'balanced',
    silenceMs: voiceSettings?.vadSilenceMs ?? 600,
    playback,
    onRecognizedSend: (text) => session.send(text),
    onAbortTurn: session.stop,
  });

  const proactive = useProactiveChat({
    assistantId,
    conversationId,
    voiceSettings,
    ttsReady: !suppressVoice && !!voiceModelStatus?.ttsReady,
    hasVisualOutlet:
      !suppressVoice &&
      (!!voiceSettings?.avatarEnabled || !!voiceSettings?.petEnabled) &&
      !quiet,
    hasChatModel,
    // speaking 不放进 busy：主动轮的 TTS 自己也会进入 speaking，不能因此自我中断
    busy:
      session.streaming ||
      handsfree.voiceState === 'listening' ||
      handsfree.voiceState === 'thinking',
    speaking: handsfree.voiceState === 'speaking',
    onAudio: voiceBridge.onAudio,
    onCancelPlayback: voiceBridge.cancelPlayback,
    notifyEnabled: notifyEnabled && Boolean(notifyBridge),
    // M1：私聊窗不发起主动搭话（主窗仍按原逻辑）
    quiet: quiet || suppressVoice,
    notifyTitle: selfOverview?.profile.displayName ?? '她',
    onNotify: notify,
  });

  const { petOpen, onAudioFrame: relayPetAudio } = useChatPetRelay({
    assistantId,
    voiceSettings,
    voiceState: handsfree.voiceState,
    messages: session.messages,
    conversationId,
    subscribeLevel: playback.subscribeLevel,
    proactiveContent: proactive.bubble?.content ?? null,
  });
  petRelayRef.current = relayPetAudio;

  return {
    voiceSettings,
    voiceModelStatus,
    ttsEnabled,
    handleTtsToggle,
    session,
    playback,
    handsfree,
    petOpen,
    proactiveBubble: proactive.bubble,
    dismissProactive: proactive.dismiss,
  };
}
