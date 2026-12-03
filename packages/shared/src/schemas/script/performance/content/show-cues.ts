/**
 * v6.1 L5：按演出类型（ShowType）限制可用 cue。
 *
 * 演出类型即能力子集：对话剧只要走位/镜头，唱歌才允许 BGM 与麦克风，
 * 舞蹈允许动作序列与灯光切换，小品最全。生成器与演出谱共用这份策略。
 */

import type { Cue } from '../../cues';
import { SHOW_TYPES, type ShowType } from '../../show';

export type CueKind = Cue['kind'];

/** 所有演出类型共用：身体/表情/台词/停顿/分支 */
const BASE_CUES: readonly CueKind[] = [
  'pose',
  'gesture',
  'motion',
  'behavior',
  'scale',
  'expression',
  'look',
  'line',
  'speak',
  'wait',
  'branch',
];

export const SHOW_TYPE_CUES: Readonly<Record<ShowType, readonly CueKind[]>> = {
  dialogue: [...BASE_CUES, 'move', 'camera'],
  song: [...BASE_CUES, 'move', 'camera', 'sound', 'sequence', 'prop'],
  dance: [...BASE_CUES, 'move', 'camera', 'sequence', 'effect'],
  skit: [...BASE_CUES, 'move', 'camera', 'sound', 'sequence', 'prop', 'effect', 'emit'],
};

/** 该演出类型允许的 cue 类型 */
export function allowedCueKinds(showType: ShowType): readonly CueKind[] {
  return SHOW_TYPE_CUES[showType] ?? SHOW_TYPE_CUES.dialogue;
}

export function isCueAllowedForShowType(kind: CueKind, showType: ShowType): boolean {
  return allowedCueKinds(showType).includes(kind);
}

/** 校验用：列出该类型不开放的 cue（去重，保持出现顺序） */
export function disallowedCueKinds(cues: readonly Cue[], showType: ShowType): CueKind[] {
  const blocked = new Set<CueKind>();
  for (const cue of cues) {
    if (!isCueAllowedForShowType(cue.kind, showType)) blocked.add(cue.kind);
  }
  return [...blocked];
}

export const SHOW_TYPE_IDS: readonly ShowType[] = SHOW_TYPES;
