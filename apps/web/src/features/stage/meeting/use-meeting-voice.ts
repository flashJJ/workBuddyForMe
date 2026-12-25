'use client';

import * as React from 'react';
import { speechFallbackTtlMs, type StageCastMember, type StageSlot } from '@wbfm/shared/schemas';
import type { MeetingMessageRecord } from '@wbfm/shared/types';
import type { StageVoice } from '../voice/use-stage-voice';
import type { StageClearSpeech } from '../stage-runtime/use-stage-speech-state';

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

/** 只朗读开启声音后新落库的助手消息；stop 使旧 drain 失效，新代际可重新接管队列。 */
export function useMeetingVoice({
  meetingId, enabled, messages, cast, voice, showSpeech, clearSpeech, onError,
}: Options) {
  const spoken = React.useRef(new Set<string>());
  const initialized = React.useRef(false);
  const wasEnabled = React.useRef(false);
  const queue = React.useRef<MeetingMessageRecord[]>([]);
  const drainToken = React.useRef<object | null>(null);
  const generation = React.useRef(0);
  const enabledRef = React.useRef(enabled);
  enabledRef.current = enabled;
  const previousMeetingId = React.useRef(meetingId);
  const previousEnabled = React.useRef(enabled);
  const [speakingSeq, setSpeakingSeq] = React.useState<number | null>(null);
  const [fallbackSeq, setFallbackSeq] = React.useState<number | null>(null);
  const voiceRef = React.useRef(voice);
  voiceRef.current = voice;
  const castRef = React.useRef(cast);
  castRef.current = cast;
  const showRef = React.useRef(showSpeech);
  showRef.current = showSpeech;
  const clearRef = React.useRef(clearSpeech);
  clearRef.current = clearSpeech;

  const drain = React.useCallback(async () => {
    if (drainToken.current || !enabledRef.current || queue.current.length === 0) return;
    const token = {};
    drainToken.current = token;
    const currentGeneration = generation.current;
    try {
      while (queue.current.length > 0 && generation.current === currentGeneration) {
        const message = queue.current.shift()!;
        const member = castRef.current.find((m) => m.refId === message.speakerId);
        if (!member) continue;
        setSpeakingSeq(message.seq);
        setFallbackSeq(null);
        const speechId = showRef.current(member.slot, message.content);
        const result = await voiceRef.current.speak(
          message.content,
          member.avatarModelId,
          member.voicePreference?.speakerSid,
        );
        if (generation.current !== currentGeneration) break;
        if (result === 'failed') {
          setFallbackSeq(message.seq);
          showRef.current(member.slot, message.content, speechFallbackTtlMs(message.content));
          onError?.('会议语音不可用，已保留字幕');
        } else {
          clearRef.current(member.slot, speechId);
        }
      }
    } finally {
      if (drainToken.current === token) {
        drainToken.current = null;
        if (generation.current === currentGeneration) setSpeakingSeq(null);
        // failed 的 fallbackSeq 保留到下一条、stop/关声或字幕 TTL；played 已在下一条开始前清空。
        if (enabledRef.current && queue.current.length > 0) void drain();
      }
    }
  }, [onError]);

  React.useEffect(() => {
    const meetingChanged = previousMeetingId.current !== meetingId;
    previousMeetingId.current = meetingId;
    spoken.current.clear();
    initialized.current = false;
    wasEnabled.current = false;
    queue.current = [];
    generation.current += 1;
    drainToken.current = null;
    voiceRef.current.stop();
    if (meetingChanged) clearRef.current();
    setSpeakingSeq(null);
    setFallbackSeq(null);
  }, [meetingId]);

  React.useEffect(() => {
    const turnedOff = previousEnabled.current && !enabled;
    previousEnabled.current = enabled;
    if (enabled) return;
    generation.current += 1;
    queue.current = [];
    drainToken.current = null;
    voiceRef.current.stop();
    if (turnedOff) clearRef.current();
    setSpeakingSeq(null);
    setFallbackSeq(null);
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
    if (!wasEnabled.current) {
      for (const message of messages) spoken.current.add(message.id);
    }
    wasEnabled.current = true;
    for (const message of messages) {
      if (message.speakerKind !== 'assistant' || spoken.current.has(message.id)) continue;
      spoken.current.add(message.id);
      queue.current.push(message);
    }
    void drain();
  }, [messages, enabled, drain]);

  const stop = React.useCallback(() => {
    generation.current += 1;
    queue.current = [];
    drainToken.current = null;
    voiceRef.current.stop();
    setSpeakingSeq(null);
    setFallbackSeq(null);
  }, []);

  React.useEffect(() => () => {
    generation.current += 1;
    drainToken.current = null;
    voiceRef.current.stop();
  }, []);

  return { speakingSeq, fallbackSeq, stop };
}
