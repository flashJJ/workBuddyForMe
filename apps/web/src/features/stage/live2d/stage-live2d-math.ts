import type { ActorLayout } from '../stage-runtime/stage-layout';

/** 口型增益：角色音量 0..1 放大到 Live2D 口型参数上限 */
export const LIP_GAIN = 3.2;
/** 超过该静默时长才允许待机动作 */
export const IDLE_QUIET_MS = 2500;
export const IDLE_INTERVAL_MIN = 7000;
export const IDLE_INTERVAL_MAX = 14000;

export function lipLevel(level: number): number {
  return level > 0.01 ? Math.min(1, level * LIP_GAIN) : 0;
}

export function idleDelay(random: number = Math.random()): number {
  return IDLE_INTERVAL_MIN + random * (IDLE_INTERVAL_MAX - IDLE_INTERVAL_MIN);
}

export interface ModelTransform {
  scale: number;
  x: number;
  y: number;
  zIndex: number;
}

/** 槽位布局 → 模型缩放/坐标/层级；舞台尺寸缺失时返回 null */
export function computeModelTransform(input: {
  layout: ActorLayout;
  originalWidth: number;
  originalHeight: number;
  stageW: number;
  stageH: number;
}): ModelTransform | null {
  const { layout, originalWidth, originalHeight, stageW, stageH } = input;
  if (!stageW || !stageH) return null;
  const boxH = (layout.heightVh / 100) * stageH;
  const boxW = (layout.widthVh / 100) * stageH;
  const fit = Math.min(boxW / originalWidth, boxH / originalHeight);
  return {
    scale: fit * 0.92,
    x: (layout.leftPct / 100) * stageW,
    y: (layout.topPct / 100) * stageH + boxH / 2 + 4,
    zIndex: layout.zIndex,
  };
}

/** 指针相对舞台的归一化坐标（-1..1），宿主尺寸为 0 时返回 null */
export function normalizePointer(
  rect: { left: number; top: number; width: number; height: number },
  clientX: number,
  clientY: number,
): { nx: number; ny: number } | null {
  if (!rect.width || !rect.height) return null;
  return {
    nx: ((clientX - rect.left) / rect.width - 0.5) * 2,
    ny: ((clientY - rect.top) / rect.height - 0.5) * 2,
  };
}
