import type { CSSProperties } from 'react';

/** 与 pet-drag-controller 的 DIP 阈值等价的 CSS 像素阈值（轴对齐 AND 判定） */
export const DRAG_THRESHOLD_PX = 6;
/** 长按判定阈值（ms） */
export const LONGPRESS_THRESHOLD_MS = 500;

export const BODY_HIT_STYLE = {
  WebkitAppRegion: 'no-drag',
  left: '15%',
  right: '15%',
  top: '38%',
  bottom: '0',
} as CSSProperties;

export const HEAD_HIT_STYLE = {
  WebkitAppRegion: 'no-drag',
  left: '15%',
  right: '15%',
  top: '11%',
  height: '27%',
} as CSSProperties;
