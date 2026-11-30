import type { StageSlot } from '@wbfm/shared/schemas';

export interface StageLineView {
  slot: StageSlot;
  text: string;
}

/**
 * 舞台对话框取句：mock 用焦点席位，run/meeting/theater/script 用最近一句。
 * 从 stage-root 拆出的纯函数，便于单测与守行数门禁。
 */
export function resolveActiveLine(
  mode: string,
  focus: StageSlot | null,
  speech: Record<StageSlot, string | null>,
  lastLine: StageLineView | null,
): StageLineView | null {
  if (mode === 'mock') {
    if (!focus || !speech[focus]) return null;
    return { slot: focus, text: speech[focus]! };
  }
  return lastLine;
}
