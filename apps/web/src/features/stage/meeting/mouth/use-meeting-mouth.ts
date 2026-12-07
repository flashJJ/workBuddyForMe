'use client';

import * as React from 'react';
import type { StageSlot } from '@wbfm/shared/schemas';
import { stageMouthInput, type MeetingMouthState } from './meeting-mouth';

interface Options {
  mode: string;
  sound: boolean;
  cast: ReadonlyArray<{ slot: StageSlot }>;
  speakingSlot: StageSlot | null;
  speech: Record<StageSlot, string | null>;
  levelReader: (slot: StageSlot) => () => number;
  voice: { speaking: boolean; getLevel: () => number };
}

export type StageMouthBySlot = Map<StageSlot, { speaking: boolean; getLevel: () => number }>;

/** 会议语音归属状态在 root 组合；其他模式仍由 controller speaker 驱动。 */
export function useMeetingMouth(options: Options) {
  const [mouth, setMouth] = React.useState<MeetingMouthState>({ slot: null, fallback: false });
  const mouthBySlot = React.useMemo(() => new Map(options.cast.map(({ slot }) => [slot, stageMouthInput({
    mode: options.mode,
    sound: options.sound,
    mouth,
    slot,
    controllerSpeaking: slot === options.speakingSlot,
    controllerSpeech: Boolean(options.speech[slot]),
    voiceSpeaking: options.voice.speaking,
    levelReader: options.levelReader(slot),
    voiceLevel: options.voice.getLevel,
  })])), [mouth, options]);
  return { mouth, setMouth, mouthBySlot };
}
