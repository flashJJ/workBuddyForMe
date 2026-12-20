/**
 * 桌宠漫游步态预设存档（v7.10 后续）。
 * - `walk` 当前产品默认生效（RoamingGaitLayer 的常量由本档位派生）；
 * - `march` 收录最初版“踏步/正步”观感参数，后续可作素材动作直接复用；
 * - `stroll` 为 B-174 的慢速散步/漫步档，`brisk` 为后续快步走预留。
 * 窗移速度/距离属于主进程漫游节奏，见 desktop pet-roaming-path.ts。
 */
export type RoamingGaitPresetId = 'march' | 'stroll' | 'walk' | 'brisk';

export interface RoamingGaitPreset {
  id: RoamingGaitPresetId;
  label: string;
  usage: string;
  /** 相对冻结 profile 1Hz 的步频倍率 */
  cadenceScale: number;
  /** 摆臂缩放（1 = 直接使用冻结 armSwingRad 0.48rad） */
  armSwingScale: number;
  /** 是否按待机垂臂手线把摆臂中心校到竖直（前后对称） */
  armCenter: boolean;
  /** 摆动腿抬升倍率 */
  swingLiftScale: number;
  /** 摆动脚抬升峰值位置 u（0..1） */
  swingLiftPeak: number;
  /** 摆动脚水平前送 easing 幂次（1 = 原 smoothstep） */
  swingEasePower: number;
  /** 步幅上限占腿长比例；null = 不加产品上限（原冻结行为） */
  maxStrideRatio: number | null;
}

export const ROAMING_GAIT_PRESETS = {
  march: {
    id: 'march',
    label: '踏步（最初版，收录作素材动作）',
    usage: '最初产品漫游观感：冻结 profile 默认 1Hz + armSwingRad 0.48rad 全幅摆臂、smoothstep 与原 sin 抬升、无中心偏置',
    cadenceScale: 1,
    armSwingScale: 1,
    armCenter: false,
    swingLiftScale: 1,
    swingLiftPeak: 0.5,
    swingEasePower: 1,
    maxStrideRatio: null,
  },
  stroll: {
    id: 'stroll',
    label: '散步/漫步（B-174 慢速）',
    usage: '慢速档：0.58× 步频 + 长步幅与快升稳降抬腿，观感偏慢动作，保留作对比档',
    cadenceScale: 0.58,
    armSwingScale: 0.4,
    armCenter: true,
    swingLiftScale: 1.45,
    swingLiftPeak: 0.6,
    swingEasePower: 1.35,
    maxStrideRatio: 0.78,
  },
  walk: {
    id: 'walk',
    label: '日常走路（当前产品默认）',
    usage: 'B-175 日常步态：0.9× 步频 + 0.74×腿长步幅上限 + 对称摆臂与收拢小腿；配合窗速 140dip/s、span 360dip',
    cadenceScale: 0.9,
    armSwingScale: 0.4,
    armCenter: true,
    swingLiftScale: 1.45,
    swingLiftPeak: 0.6,
    swingEasePower: 1.35,
    maxStrideRatio: 0.74,
  },
  brisk: {
    id: 'brisk',
    label: '快步走（后续档位预留）',
    usage: '未来快步档：1.15× 步频、略收抬腿与摆臂，仍受步幅上限与 IK 可达约束',
    cadenceScale: 1.15,
    armSwingScale: 0.45,
    armCenter: true,
    swingLiftScale: 1.25,
    swingLiftPeak: 0.55,
    swingEasePower: 1.2,
    maxStrideRatio: 0.74,
  },
} as const satisfies Record<RoamingGaitPresetId, RoamingGaitPreset>;
