/** 舞台口型：真实语音电平优先，合成失败/未启用时回到控制器正弦口型 */
export function stageLevel(
  base: () => number,
  active: boolean,
  voiceLevel: () => number,
): () => number {
  return () => Math.max(base(), active ? voiceLevel() : 0);
}
