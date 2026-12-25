'use client';

import * as React from 'react';
import type { StageDirection, StageSlot } from '@wbfm/shared/schemas';
import { slotRecord } from '../stage-view/stage-defaults';

export type StageSpeechRecord = Record<StageSlot, string | null>;
export type StageClearSpeech = (slot?: StageSlot, speechId?: number) => void;

interface SpeechToken {
  id: number;
  text: string;
}

/**
 * B-125：字幕留存与“谁正在说话”共用一份状态，但必须独立于镜头焦点。
 * 每次发言有独立 speechId；旧 Promise、旧 TTL、旧模式只能清自己那一代。
 */
export function useStageSpeechState() {
  const [speech, setSpeech] = React.useState<StageSpeechRecord>(() => slotRecord<string | null>(null));
  const [speaker, setSpeaker] = React.useState<StageSlot | null>(null);
  const speechRef = React.useRef(speech);
  const tokens = React.useRef(new Map<StageSlot, SpeechToken>());
  const nextSpeechId = React.useRef(1);
  const timers = React.useRef(new Map<StageSlot, ReturnType<typeof setTimeout>>());

  const clearTimers = React.useCallback(() => {
    for (const timer of timers.current.values()) clearTimeout(timer);
    timers.current.clear();
  }, []);

  const clearSpeech = React.useCallback<StageClearSpeech>((slot, speechId) => {
    const slots = slot ? [slot] : (Object.keys(slotRecord(null)) as StageSlot[]);
    const targetSlot = speechId !== undefined
      ? slots.find((key) => tokens.current.get(key)?.id === speechId)
      : slot;
    // 带 id 的旧回调不能清掉同席位的新发言；不带 id 的全清用于终止/切场。
    if (speechId !== undefined && !targetSlot) return;

    const prev = speechRef.current;
    const next = { ...prev };
    let changed = false;
    for (const key of slots) {
      if (speechId !== undefined && key !== targetSlot) continue;
      const timer = timers.current.get(key);
      if (timer) clearTimeout(timer);
      timers.current.delete(key);
      tokens.current.delete(key);
      if (next[key]) {
        next[key] = null;
        changed = true;
      }
    }
    if (changed) {
      speechRef.current = next;
      setSpeech(next);
    }
    setSpeaker((current) => {
      if (!current) return current;
      if (targetSlot && current !== targetSlot) return current;
      return null;
    });
  }, []);

  const showSpeech = React.useCallback((
    slot: StageSlot,
    text: string,
    ttlMs?: number,
  ): number => {
    clearTimers();
    const id = nextSpeechId.current++;
    tokens.current.clear();
    tokens.current.set(slot, { id, text });
    const next = { ...slotRecord<string | null>(null), [slot]: text };
    speechRef.current = next;
    setSpeech(next);
    setSpeaker(slot);
    if (!ttlMs) return id;
    const timer = setTimeout(() => {
      // 已 clear 的旧回调若仍迟到执行，不得删掉新一代 timer 句柄。
      if (timers.current.get(slot) !== timer) return;
      timers.current.delete(slot);
      if (tokens.current.get(slot)?.id !== id) return;
      const expired = { ...speechRef.current, [slot]: null };
      speechRef.current = expired;
      tokens.current.delete(slot);
      setSpeech(expired);
      setSpeaker((current) => current === slot ? null : current);
    }, ttlMs);
    timers.current.set(slot, timer);
    return id;
  }, [clearTimers]);

  const applySpeechDirection = React.useCallback((d: Extract<StageDirection, { t: 'speech' | 'cast' }>) => {
    if (d.t === 'speech') showSpeech(d.slot, d.text, d.ttlMs);
    else {
      clearTimers();
      tokens.current.clear();
      speechRef.current = slotRecord<string | null>(null);
      setSpeech(speechRef.current);
      setSpeaker(null);
    }
  }, [clearTimers, showSpeech]);

  React.useEffect(() => clearTimers, [clearTimers]);

  return { speech, speaker, clearSpeech, showSpeech, applySpeechDirection, setSpeech };
}
