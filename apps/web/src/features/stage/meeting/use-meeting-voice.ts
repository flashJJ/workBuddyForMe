'use client';

import * as React from 'react';
import { speechFallbackTtlMs, type StageCastMember, type StageSlot } from '@wbfm/shared/schemas';
import type { MeetingMessageRecord } from '@wbfm/shared/types';
import type { StageVoice } from '../voice/use-stage-voice';
import type { StageClearSpeech } from '../use-stage-speech-state';

interface Options {
  meetingId: string | null;
  enabled: boolean;
  messages: MeetingMessageRecord[];
  cast: StageCastMember[];
  voice: StageVoice;
  showSpeech: (slot: StageSlot, text: string, ttlMs?: number) => number;
  clearSpeech: StageClearSpeech;
  onError?: (message: string) => void;
}

/**
 * 只朗读打开舞台后新落库的助手消息；历史回放进入 messages 但不自动发声。
 * 每条消息独立 generation，旧 TTS finally 不得清理新消息。
 */
export function useMeetingVoice({
  meetingId,
  enabled,
  messages,
  cast,
  voice,
  showSpeech,
  clearSpeech,
  onError,
}: Options) {
  const spoken = React.useRef(new Set<string>());
  const initialized = React.useRef(false);
  const wasEnabled = React.useRef(false);
  const queue = React.useRef<MeetingMessageRecord[]>([]);
  const draining = React.useRef(false);
  const generation = React.useRef(0);
  const [speakingSeq, setSpeakingSeq] = React.useState<number | null>(null);
  const voiceRef = React.useRef(voice);
  voiceRef.current = voice;
  const castRef = React.useRef(cast);
  castRef.current = cast;
  const showRef = React.useRef(showSpeech);
  showRef.current = showSpeech;
  const clearRef = React.useRef(clearSpeech);
  clearRef.current = clearSpeech;

  React.useEffect(() => {
    spoken.current.clear();
    initialized.current = false;
    wasEnabled.current = false;
    queue.current = [];
    generation.current += 1;
    voiceRef.current.stop();
    setSpeakingSeq(null);
  }, [meetingId]);

  React.useEffect(() => {
    if (enabled) return;
    generation.current += 1;
    queue.current = [];
    voiceRef.current.stop();
    setSpeakingSeq(null);
  }, [enabled]);

  React.useEffect(() => {
    if (!initialized.current) {
      for (const message of messages) spoken.current.add(message.id);
      initialized.current = true;
      wasEnabled.current = enabled;
      return;
    }
    if (!enabled) {
      wasEnabled.current = false;
      return;
    }
    if (!wasEnabled.current && initialized.current) {
      // 从关闭切到开启：不补播静音期间的历史；首次挂载不跳过后续新消息。
      for (const message of messages) spoken.current.add(message.id);
    }
    wasEnabled.current = true;
    for (const message of messages) {
      if (message.speakerKind !== 'assistant' || spoken.current.has(message.id)) continue;
      spoken.current.add(message.id);
      queue.current.push(message);
    }
    void drain();
    // drain 通过 ref 保持稳定；只由消息与开关驱动。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages, enabled]);

  const drain = React.useCallback(async () => {
    if (draining.current || !enabled || queue.current.length === 0) return;
    draining.current = true;
    const currentGeneration = generation.current;
    try {
      while (queue.current.length > 0 && generation.current === currentGeneration) {
        const message = queue.current.shift()!;
        const member = castRef.current.find((m) => m.refId === message.speakerId);
        if (!member) continue;
        setSpeakingSeq(message.seq);
        // 合成/播放期间不设短 TTL，避免声音未结束就提前停口型。
        const speechId = showRef.current(member.slot, message.content);
        const result = await voiceRef.current.speak(
          message.content,
          member.avatarModelId,
          member.voicePreference?.speakerSid,
        );
        if (generation.current !== currentGeneration) break;
        if (result === 'failed') {
          // 失败时恢复文本 TTL 兜底；成功/取消则立即释放本代口型。
          showRef.current(member.slot, message.content, speechFallbackTtlMs(message.content));
          onError?.('会议语音不可用，已保留字幕');
        } else {
          clearRef.current(member.slot, speechId);
        }
      }
    } finally {
      draining.current = false;
      if (generation.current === currentGeneration) {
        setSpeakingSeq(null);
        if (queue.current.length > 0) void drain();
      }
    }
  }, [enabled, onError]);

  const stop = React.useCallback(() => {
    generation.current += 1;
    queue.current = [];
    voiceRef.current.stop();
    setSpeakingSeq(null);
  }, []);

  React.useEffect(() => () => {
    generation.current += 1;
    voiceRef.current.stop();
  }, []);

  return { speakingSeq, stop };
}
