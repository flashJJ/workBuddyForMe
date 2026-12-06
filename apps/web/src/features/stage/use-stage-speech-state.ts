'use client';

import * as React from 'react';
import type { StageDirection, StageSlot } from '@wbfm/shared/schemas';
import { slotRecord } from './stage-defaults';

export type StageSpeechRecord = Record<StageSlot, string | null>;

/**
 * B-125：字幕留存与“谁正在说话”共用一份状态，但必须独立于镜头焦点。
 * 新台词是单写者；ttl 只用于本地剧本，远端 run/meeting 由 done/下一帧/cast 清理。
 */
export function useStageSpeechState() {
  const [speech, setSpeech] = React.useState<StageSpeechRecord>(() => slotRecord<string | null>(null));
  const [speaker, setSpeaker] = React.useState<StageSlot | null>(null);
  const speechRef = React.useRef(speech);
  const timers = React.useRef(new Map<StageSlot, ReturnType<typeof setTimeout>>());

  const clearTimers = React.useCallback(() => {
    for (const timer of timers.current.values()) clearTimeout(timer);
    timers.current.clear();
  }, []);

  const clearSpeech = React.useCallback((slot?: StageSlot, expected?: string) => {
    const slots = slot ? [slot] : (Object.keys(slotRecord(null)) as StageSlot[]);
    const prev = speechRef.current;
    const expectedMatches = !slot || expected === undefined || prev[slot] === expected;
    const next = { ...prev };
    let changed = false;
    for (const key of slots) {
      if (!next[key]) continue;
      if (expected !== undefined && next[key] !== expected) continue;
      const timer = timers.current.get(key);
      if (timer) clearTimeout(timer);
      timers.current.delete(key);
      next[key] = null;
      changed = true;
    }
    if (changed) {
      speechRef.current = next;
      setSpeech(next);
    }
    setSpeaker((current) => {
      if (!current || !expectedMatches) return current;
      return !slot || current === slot ? null : current;
    });
  }, []);

  const showSpeech = React.useCallback((slot: StageSlot, text: string, ttlMs?: number) => {
    clearTimers();
    const next = { ...slotRecord<string | null>(null), [slot]: text };
    speechRef.current = next;
    setSpeech(next);
    setSpeaker(slot);
    if (!ttlMs) return;
    timers.current.set(slot, setTimeout(() => {
      timers.current.delete(slot);
      if (speechRef.current[slot] !== text) return;
      const expired = { ...speechRef.current, [slot]: null };
      speechRef.current = expired;
      setSpeech(expired);
      setSpeaker((current) => current === slot ? null : current);
    }, ttlMs));
  }, [clearTimers]);

  const applySpeechDirection = React.useCallback((d: Extract<StageDirection, { t: 'speech' | 'cast' }>) => {
    if (d.t === 'speech') showSpeech(d.slot, d.text, d.ttlMs);
    else {
      clearTimers();
      speechRef.current = slotRecord<string | null>(null);
      setSpeech(speechRef.current);
      setSpeaker(null);
    }
  }, [clearTimers, showSpeech]);

  React.useEffect(() => clearTimers, [clearTimers]);

  return { speech, speaker, clearSpeech, showSpeech, applySpeechDirection, setSpeech };
}
