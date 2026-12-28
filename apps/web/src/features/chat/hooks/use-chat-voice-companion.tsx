'use client';

import * as React from 'react';
import { useHandsfreeVoice, useVoiceOutlet, useVoicePlayback, useVoiceSettings } from '@/features/voice/runtime';
import type { VoiceAudioFrame } from '@/features/voice/runtime';
import type { VoiceWindowRole } from '@wbfm/shared/pet';
import { buildObservationArmSettings } from '@wbfm/shared/observation';
import { useSettings } from '@/lib/hooks/provider';
import { useSelfOverview } from '@/features/self';
import type { NotifyPayload, WbfmNotifyBridge } from '@wbfm/shared/notify';
import { useProactiveChat, type ProactiveBubble } from './use-proactive-chat';
import { useChatSession, type ChatSession } from './use-chat-session';
import { useChatPetRelay } from '@/features/pet/bridge';
import { usePetChatVoiceGate } from '../page/pet-chat/use-pet-chat-voice-gate';

interface CompanionArgs {
  assistantId: string;
  conversationId: string | null;
  onConversationCreated: (id: string) => void;
  hasChatModel: boolean;
  /** v7.40：新会话归属项目（仅 conversationId 缺省时生效） */
  projectId?: string | null;
  /** v6.4 M2：窗口角色；host=pet-window 传 pet-chat，其余 main */
  voiceRole?: VoiceWindowRole;
}

export interface VoiceCompanion {
  /** 语音设置与模型状态（设置面板/麦克风门控复用） */
  voiceSettings: ReturnType<typeof useVoiceSettings>['settings'];
  voiceModelStatus: ReturnType<typeof useVoiceSettings>['modelStatus'];
  ttsEnabled: boolean;
  /** v6.5 M3：叠加窗口静音/失焦降级后的实际播报许可（事件脚本等复用） */
  ttsGated: boolean;
  handleTtsToggle: (next: boolean) => void;
  /** v6.5 M3：窗口级静音（随窗口状态 v2 记忆，不写全局设置） */
  muted: boolean;
  toggleMuted: () => void;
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
  projectId,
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

  // v5.6：桌宠安静模式临时抑制自动朗读与主动搭话，不改变用户的 ttsEnabled 偏好
  const quiet = voiceSettings?.petQuietMode === true;
  // v6.5 M3：窗口级静音与失焦降级（仅私聊独立窗启用；主窗只看 quiet）
  const petGate = usePetChatVoiceGate({
    enabled: voiceRole === 'pet-chat',
    quiet,
    onMuted: playback.cancel,
  });
  const voiceGate = petGate.gate;
  const ttsAllowedRef = React.useRef(false);
  ttsAllowedRef.current = ttsEnabled && voiceGate.ttsAllowed;
  const voiceSettingsRef = React.useRef(voiceSettings);
  voiceSettingsRef.current = voiceSettings;
  // 依赖只取稳定引用：owner 变化与用户开关都经 ref 读取，避免每帧重建 voiceBridge
  const voiceBridge = React.useMemo(
    () => ({
      // 发送请求时实时求值：claim 结果先写 ownerRef，随后同一轮请求即带 tts:true
      get ttsEnabled() {
        return ttsAllowedRef.current && ownerRef.current;
      },
      get observationSettings() {
        const current = voiceSettingsRef.current;
        return current ? buildObservationArmSettings(current) : undefined;
      },
      onAudio: (frame: VoiceAudioFrame) => {
        // v6.4 M2：非 owner 直接丢帧，避免双声与抢麦后残留
        if (!ownerRef.current) return;
        // v6.5 M3：静音/安静期间丢弃在途音频帧（停播后不再冒出新声音）
        if (!ttsAllowedRef.current) return;
        // v6.4 M4：字幕由播放队列的帧开始回调中继，这里只入队
        playback.enqueue(frame);
      },
      cancelPlayback: playback.cancel,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [playback.enqueue, playback.cancel],
  );

  const session = useChatSession(assistantId, conversationId, onConversationCreated, voiceBridge, projectId);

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

  // 被撤销出口：立即停播并停麦，旧窗口不再出声/采集（v6.5 起 ASR 也受租约约束）
  const outletRelease = outlet.release;

  /** v6.5：武装前先拿出口租约；已是 owner 直接放行 */
  const claimForCapture = React.useCallback(async (): Promise<boolean> => {
    if (ownerRef.current) return true;
    try {
      return await outletClaim('asr');
    } catch (error) {
      console.warn('[wbfm] 语音出口 claim 失败，保持未武装:', error);
      return false;
    }
  }, [outletClaim, ownerRef]);

  /** 解除武装时让出出口；非 owner 调用由 broker 视为 no-op */
  const releaseCapture = React.useCallback(() => {
    if (!ownerRef.current) return;
    void outletRelease();
  }, [outletRelease, ownerRef]);

  const handsfree = useHandsfreeVoice({
    asrReady: !!voiceModelStatus?.asrReady,
    // v6.5：两个窗口都可武装；是否真正采集由语音出口租约决定
    canArm: !!voiceSettings?.asrEnabled && voiceSettings.inputMode === 'vad',
    sensitivity: voiceSettings?.vadSensitivity ?? 'balanced',
    silenceMs: voiceSettings?.vadSilenceMs ?? 600,
    playback,
    onRecognizedSend: (text) => claimedSession.send(text),
    onAbortTurn: claimedSession.stop,
    beforeArm: claimForCapture,
    onDisarm: releaseCapture,
  });

  // 被撤销出口：停播并解除武装（撤销路径不调用 release，出口已易主）
  const disarmHandsfree = handsfree.disarm;
  React.useEffect(() => {
    if (outletIsOwner) return;
    cancelPlayback();
    disarmHandsfree();
  }, [outletIsOwner, cancelPlayback, disarmHandsfree]);

  // v6.5 M3：安静/窗口静音生效时立即停播；恢复后不补播
  React.useEffect(() => {
    if (!voiceGate.ttsAllowed) cancelPlayback();
  }, [voiceGate.ttsAllowed, cancelPlayback]);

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
    // v6.5 M3：quiet 收敛为门控结果（安静 > 窗口静音 > 失焦降级）
    quiet: !voiceGate.proactiveAllowed || !outletIsOwner,
    notifyTitle: selfOverview?.profile.displayName ?? '她',
    onNotify: notify,
  });

  const { petOpen } = useChatPetRelay({
    assistantId,
    voiceSettings,
    voiceState: handsfree.voiceState,
    messages: session.messages,
    conversationId,
    subscribeLevel: playback.subscribeLevel,
    subscribeFrameStart: playback.subscribeFrameStart,
    proactiveContent: proactive.bubble?.content ?? null,
  });

  return {
    voiceSettings,
    voiceModelStatus,
    ttsEnabled,
    ttsGated: ttsEnabled && voiceGate.ttsAllowed,
    handleTtsToggle,
    muted: petGate.muted,
    toggleMuted: petGate.toggleMuted,
    session: claimedSession,
    playback,
    handsfree,
    petOpen,
    proactiveBubble: proactive.bubble,
    dismissProactive: proactive.dismiss,
  };
}
