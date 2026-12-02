'use client';

import * as React from 'react';
import { useHandsfreeVoice, useVoiceOutlet, useVoicePlayback, useVoiceSettings } from '@/features/voice/runtime';
import type { VoiceAudioFrame } from '@/features/voice/runtime';
import type { VoiceWindowRole } from '@wbfm/shared/pet';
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
  /** v6.4 M2：窗口角色；host=pet-window 传 pet-chat，其余 main */
  voiceRole?: VoiceWindowRole;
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
  voiceRole = 'main',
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
  // v6.4 M2：语音出口租约（默认主窗；私聊窗 claim 后接管）
  const outlet = useVoiceOutlet(voiceRole);
  const outletClaim = outlet.claim;
  const outletIsOwner = outlet.isOwner;
  const ownerRef = outlet.isOwnerRef;
  const cancelPlayback = playback.cancel;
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
  const ttsAllowedRef = React.useRef(false);
  ttsAllowedRef.current = ttsEnabled && !quiet;
  // 依赖只取稳定引用：owner 变化与用户开关都经 ref 读取，避免每帧重建 voiceBridge
  const voiceBridge = React.useMemo(
    () => ({
      // 发送请求时实时求值：claim 结果先写 ownerRef，随后同一轮请求即带 tts:true
      get ttsEnabled() {
        return ttsAllowedRef.current && ownerRef.current;
      },
      onAudio: (frame: VoiceAudioFrame) => {
        // v6.4 M2：非 owner 直接丢帧，避免双声与抢麦后残留
        if (!ownerRef.current) return;
        playback.enqueue(frame);
        petRelayRef.current(frame);
      },
      cancelPlayback: playback.cancel,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [playback.enqueue, playback.cancel],
  );

  const session = useChatSession(assistantId, conversationId, onConversationCreated, voiceBridge);

  // 发送前抢占出口：ownerRef 未就绪时先 claim 再请求，保证本轮 TTS 由当前窗口发起
  const claimVoice = React.useCallback(async (): Promise<boolean> => {
    if (ownerRef.current) return true;
    return outletClaim('send');
  }, [outletClaim, ownerRef]);
  const claimedSession = React.useMemo<ChatSession>(
    () => ({
      ...session,
      send: (content, attachmentIds) => {
        if (ownerRef.current) return session.send(content, attachmentIds);
        void claimVoice().then(() => session.send(content, attachmentIds));
      },
      sendTask: (content, options) => {
        if (ownerRef.current) return session.sendTask(content, options);
        return claimVoice().then(() => session.sendTask(content, options));
      },
      retry: () => {
        if (ownerRef.current) return session.retry();
        void claimVoice().then(() => session.retry());
      },
      retryWithFallback: () => {
        if (ownerRef.current) return session.retryWithFallback();
        void claimVoice().then(() => session.retryWithFallback());
      },
    }),
    [session, claimVoice, ownerRef],
  );

  // 被撤销出口：立即停播，旧窗口不再出声
  React.useEffect(() => {
    if (!outletIsOwner) cancelPlayback();
  }, [outletIsOwner, cancelPlayback]);

  const handsfree = useHandsfreeVoice({
    asrReady: !!voiceModelStatus?.asrReady,
    // M2：ASR 仍只给主窗且必须是 owner（私聊窗 ASR 留 P1）
    canArm:
      voiceRole === 'main' &&
      outletIsOwner &&
      !!voiceSettings?.asrEnabled &&
      voiceSettings.inputMode === 'vad',
    sensitivity: voiceSettings?.vadSensitivity ?? 'balanced',
    silenceMs: voiceSettings?.vadSilenceMs ?? 600,
    playback,
    onRecognizedSend: (text) => claimedSession.send(text),
    onAbortTurn: claimedSession.stop,
  });

  const proactive = useProactiveChat({
    assistantId,
    conversationId,
    voiceSettings,
    ttsReady: outletIsOwner && !!voiceModelStatus?.ttsReady,
    hasVisualOutlet:
      outletIsOwner &&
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
    // M2：非 owner 不发起主动搭话（主窗默认 owner）
    quiet: quiet || !outletIsOwner,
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
    session: claimedSession,
    playback,
    handsfree,
    petOpen,
    proactiveBubble: proactive.bubble,
    dismissProactive: proactive.dismiss,
  };
}
