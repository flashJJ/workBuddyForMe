'use client';

import * as React from 'react';
import { resolveAvatarVoice } from '@wbfm/shared/schemas';
import { withManagedHeaders } from '@/lib/api/client';
import { API } from '@/lib/api/endpoints';
import { wavToVoiceFrame } from '@/features/events/ui';
import { useVoicePlayback } from '@/features/voice/runtime';
import { useVoiceOutlet } from '@/features/voice/outlet';

/** 单句合成上限（voiceTtsRequestSchema 的 2000 字上限内留余量） */
const TTS_TEXT_MAX = 1800;

export type StageSpeakResult = 'played' | 'silent' | 'failed' | 'canceled';

export interface StageVoice {
  /**
   * 合成并播放一句台词；返回是否真的播完（模型缺失/网络失败为 failed）。
   * speakerSid 为 cast 的显式声线偏好，缺省/越界时按 avatarModelId 解析。
   */
  speak: (
    text: string,
    avatarModelId: string,
    speakerSid?: number | null,
  ) => Promise<StageSpeakResult>;
  stop: () => void;
  /** 用户手势内同步解锁音频上下文（首句自动播放策略） */
  unlock: () => void;
  speaking: boolean;
  getLevel: () => number;
}

/**
 * 舞台台词语音：复用 /api/voice/tts 与唯一播放队列。
 * 与对话页不同，舞台没有 SSE 音频流，这里按整句合成后单段入队；
 * 口型由播放电平驱动，合成失败时回落到控制器里的正弦口型。
 */
export function useStageVoice(): StageVoice {
  const { enqueue, cancel, waitDrained, getLevel, unlock, speaking } = useVoicePlayback();
  // v7.71 U6-1：舞台与主窗/私聊窗共用唯一语音出口租约，避免跨窗同时出声/抢麦
  const outlet = useVoiceOutlet('stage');
  const { isOwner, isOwnerRef, claim } = outlet;
  const abortRef = React.useRef<AbortController | null>(null);
  const hadOwnedRef = React.useRef(false);

  const stop = React.useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    cancel();
  }, [cancel]);

  // 被其他窗口抢占出口：立即停播并中止在途合成，旧场景不继续出声
  React.useEffect(() => {
    if (isOwner) {
      hadOwnedRef.current = true;
      return;
    }
    if (!hadOwnedRef.current) return;
    hadOwnedRef.current = false;
    abortRef.current?.abort();
    abortRef.current = null;
    cancel();
  }, [isOwner, cancel]);

  // 打开舞台即接管语音出口：隐藏的主窗/私聊窗旧 TTS 立即让位，不让旧场景继续出声
  React.useEffect(() => {
    if (typeof window === 'undefined' || !window.wbfm?.voice) return;
    if (isOwnerRef.current) return;
    void claim('send').catch(() => false);
  }, [claim, isOwnerRef]);

  const speak = React.useCallback(
    async (
      text: string,
      avatarModelId: string,
      speakerSid?: number | null,
    ): Promise<StageSpeakResult> => {
      if (!isOwnerRef.current && !(await claim('send'))) return 'failed';
      stop();
      const clean = text.trim().slice(0, TTS_TEXT_MAX);
      if (!clean) return 'silent';
      const controller = new AbortController();
      abortRef.current = controller;
      try {
        const voice = resolveAvatarVoice(avatarModelId, { speakerSid });
        const response = await fetch(
          API.voiceTts,
          withManagedHeaders({
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              text: clean,
              speakerId: voice.sid,
            }),
            signal: controller.signal,
          }),
        );
        if (!response.ok) return controller.signal.aborted ? 'canceled' : 'failed';
        if (response.status === 204) return 'silent';
        const frame = wavToVoiceFrame(await response.arrayBuffer(), clean);
        if (!frame) return 'failed';
        if (controller.signal.aborted) return 'canceled';
        enqueue(frame);
        await waitDrained(controller.signal);
        return 'played';
      } catch {
        return controller.signal.aborted ? 'canceled' : 'failed';
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
      }
    },
    [claim, enqueue, isOwnerRef, stop, waitDrained],
  );

  React.useEffect(
    () => () => {
      abortRef.current?.abort();
    },
    [],
  );

  return { speak, stop, unlock, speaking, getLevel };
}
