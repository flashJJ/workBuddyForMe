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

/**
 * v6.2 M0：真实灯光契约（场景内 three.js 灯光）。
 *
 * 与上面的 CSS 叠色并存：CSS 负责氛围染色，本表负责角色受光。
 * 预算：每个角色场景最多 3 盏动态灯（半球 + 主光 + 轮廓光），不开阴影。
 */
export interface StageLightingRig {
  hemisphere: { sky: string; ground: string; intensity: number };
  key: { color: string; intensity: number; position: [number, number, number] };
  rim: { color: string; intensity: number };
}

/** 每席场景允许的动态灯上限（超过需要重新评估帧率预算） */
export const STAGE_LIGHTING_MAX_DYNAMIC_LIGHTS = 3;

export const STAGE_LIGHTING_RIGS: Readonly<Record<StageLightingPreset, StageLightingRig>> = {
  warm: {
    hemisphere: { sky: '#fff4e6', ground: '#3a2a1f', intensity: 1.2 },
    key: { color: '#ffd9a8', intensity: 1.6, position: [1, 2, 2] },
    rim: { color: '#ffb86b', intensity: 0.4 },
  },
  cool: {
    hemisphere: { sky: '#dfeaff', ground: '#1c2433', intensity: 1 },
    key: { color: '#bfd4ff', intensity: 1.3, position: [1, 2, 2] },
    rim: { color: '#6b8ce8', intensity: 0.5 },
  },
  spot: {
    hemisphere: { sky: '#fff8e8', ground: '#141414', intensity: 0.5 },
    key: { color: '#fff2d0', intensity: 2.2, position: [0.4, 3, 1.8] },
    rim: { color: '#fff2d0', intensity: 0.6 },
  },
  none: {
    hemisphere: { sky: '#ffffff', ground: '#444444', intensity: 1.2 },
    key: { color: '#ffffff', intensity: 1.5, position: [1, 2, 2] },
    rim: { color: '#000000', intensity: 0 },
  },
};

export function lightingRigFor(preset: StageLightingPreset): StageLightingRig {
  return STAGE_LIGHTING_RIGS[preset];
}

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

/** ShowType → 默认灯光；显式 `stage.lighting` > 观众偏好 > ShowType 默认 */
export function resolveSceneLighting(
  showType: ShowType,
  explicit?: StageLightingPreset,
  preferred?: StageLightingPreset | null,
): StageLightingPreset {
  return explicit ?? preferred ?? lightingForShowType(showType);
}
