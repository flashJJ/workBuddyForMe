/**
 * v6.0 M2：灯光情绪预设（纯数据）。
 *
 * 只定义色彩/透明度/滤镜，渲染端（舞台背景或桌宠画布）按自身能力消费；
 * 场景未显式声明时按 ShowType 取默认值。
 */

import type { ShowType, StageLightingPreset } from '../../show';

export interface LightingStyle {
  /** 叠加光颜色（渲染端做低透明度叠色） */
  color: string;
  /** 0..1，建议 ≤0.25，避免盖住角色表情 */
  opacity: number;
  /** CSS mix-blend-mode：深色背景上 warm/spot 用 screen 才看得出来 */
  blendMode: 'normal' | 'screen' | 'soft-light' | 'overlay';
  /** 画布滤镜（CSS filter 口径） */
  filter: string;
}

export const STAGE_LIGHTING_STYLES: Readonly<Record<StageLightingPreset, LightingStyle>> = {
  warm: {
    color: '#f0b46a',
    opacity: 0.24,
    blendMode: 'screen',
    filter: 'saturate(1.05) brightness(1.03)',
  },
  cool: {
    color: '#6b8ce8',
    opacity: 0.16,
    blendMode: 'soft-light',
    filter: 'saturate(0.92) brightness(0.98)',
  },
  spot: {
    color: '#fff2d0',
    opacity: 0.2,
    blendMode: 'screen',
    filter: 'contrast(1.05) brightness(1.02)',
  },
  none: { color: '#000000', opacity: 0, blendMode: 'normal', filter: 'none' },
};

/** ShowType → 默认灯光；显式 `stage.lighting` 优先 */
export function lightingForShowType(showType: ShowType): StageLightingPreset {
  switch (showType) {
    case 'song':
      return 'spot';
    case 'dance':
      return 'cool';
    case 'dialogue':
    case 'skit':
      return 'warm';
  }
}

export function resolveSceneLighting(
  showType: ShowType,
  explicit?: StageLightingPreset,
): StageLightingPreset {
  return explicit ?? lightingForShowType(showType);
}
