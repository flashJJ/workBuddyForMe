import type { StageSlot } from '@wbfm/shared/schemas';
import { stageLevel } from '../../panels/stage-level';

export interface MeetingMouthState {
  slot: StageSlot | null;
  fallback: boolean;
}

interface MouthInput {
  mode: string;
  sound: boolean;
  mouth: MeetingMouthState;
  slot: StageSlot;
  controllerSpeaking: boolean;
  controllerSpeech: boolean;
  voiceSpeaking: boolean;
  levelReader: () => number;
  voiceLevel: () => number;
}

/** 会议开声时口型只属于 TTS 当前消息；合成等待期保持静默，失败才用文本兜底。 */
export function stageMouthInput(input: MouthInput): { speaking: boolean; getLevel: () => number } {
  if (input.mode !== 'meeting' || !input.sound) {
    const speaking = input.controllerSpeaking && input.controllerSpeech;
    return {
      speaking,
      getLevel: stageLevel(input.levelReader, input.voiceSpeaking && speaking, input.voiceLevel),
    };
  }
  const owned = input.mouth.slot === input.slot;
  const fallback = owned && input.mouth.fallback && input.controllerSpeech;
  // 等待 TTS 合成时不允许无声正弦；失败兜底还必须有未过期的 controller speech。
  const speaking = owned && input.controllerSpeech && (input.voiceSpeaking || fallback);
  return {
    speaking,
    getLevel: stageLevel(
      fallback ? input.levelReader : () => 0,
      owned && !input.mouth.fallback && input.voiceSpeaking && input.controllerSpeech,
      input.voiceLevel,
    ),
  };
}
