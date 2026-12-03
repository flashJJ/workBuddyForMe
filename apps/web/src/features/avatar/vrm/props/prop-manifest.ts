/**
 * 道具 manifest（S2/S4/S5）：运行时只认这里的 id，剧本/AI 不能引用未登记资产。
 *
 * 当前 GLB 为项目自建占位资产（CC0-1.0），由
 * `scripts/avatar/generate-props.mjs` 生成；替换外部 CC0 GLB 时保持文件名与原点约定即可。
 */
import type { PropPackKind, PropPackLicense } from '@wbfm/shared/schemas';
import type { PropAnimationId } from './prop-animation';

export type PropLicense = PropPackLicense;
export type PropKind = PropPackKind;

export interface PropSpec {
  id: string;
  /** public 下的 GLB 路径 */
  url: string;
  /** hand = 挂 raw hand；stage = 挂渲染场景根节点 */
  kind: PropKind;
  license: PropLicense;
  /** hand：原点相对掌心沿掌心法线的距离（米） */
  contact?: number;
  /** hand：掌侧向偏移（米） */
  lateral?: number;
  /** hand：默认持物姿态（手臂 + 手指） */
  handPose?: string;
  /** v6.2 M3：持物手（缺省 right）；both = 双手持握，主挂右手 */
  hand?: 'left' | 'right' | 'both';
  /** v6.2 M3：放到承托件上时原点离台面的高度（米） */
  restY?: number;
  /** v6.2 M3：放到承托件上的水平偏移（米，相对承托件原点） */
  placeOffset?: [number, number];
  /** v6.2 M3：承托件台面高度（米，含 scale；放在其上的道具以此为基准） */
  topY?: number;
  /** 资产尺度（1 = 原始米制） */
  scale?: number;
  /** hand：朝向修正（绕世界 Y，弧度） */
  yaw?: number;
  /** v6.6 hand：沿世界 Y 抬升（米），把细杆中点送进拳心 */
  alongY?: number;
  /** v6.6 hand：绕世界 X 倾斜（弧度，正值朝前） */
  pitch?: number;
  /** stage：场景坐标（米），原点在道具底部中心 */
  position?: [number, number, number];
  /** stage：绕 Y 朝向（弧度） */
  rotationY?: number;
  /** S5：道具自身动画（白名单，运行时按 id 采样） */
  animation?: PropAnimationId;
  /** v6.0 M3：use 时触发的手臂/手指姿势 */
  usePose?: string;
}

/** v6.0 M3：允许成对出现的道具（base 为场景承托，on 为手持道具） */
export interface PropPairSpec {
  base: string;
  on: string;
}

export const PROP_PAIRS: readonly PropPairSpec[] = [
  { base: 'stool', on: 'guitar' },
  { base: 'table', on: 'teacup' },
  { base: 'cushion', on: 'book' },
];

const PROP_HOLD = 'pose.prop-hold';
const CC0 = 'CC0-1.0' as const;

/** v4.3 M3：内置道具与包内道具共用同一注册表结构 */
export type PropRegistry = Readonly<Record<string, PropSpec>>;

export const PROPS: PropRegistry = {
  teacup: {
    id: 'teacup',
    url: '/props/teacup.glb',
    kind: 'hand',
    license: CC0,
    contact: 0.005,
    lateral: 0.01,
    handPose: 'pose.hold-cup',
    animation: 'pour',
    usePose: 'pose.hold-cup',
    // 茶杯 GLB 原点在杯底（lathe 从 y=0 起），放到台面时不需要再抬高
    restY: 0,
    placeOffset: [0.07, 0.03],
  },
  bowl: {
    id: 'bowl',
    url: '/props/bowl.glb',
    kind: 'hand',
    license: CC0,
    contact: 0.03,
    lateral: 0.012,
    handPose: 'pose.eat-hold',
    hand: 'both',
    animation: 'wipe',
    usePose: 'pose.eat-hold',
  },
  book: {
    id: 'book',
    url: '/props/book.glb',
    kind: 'hand',
    license: CC0,
    contact: 0.1,
    lateral: 0.014,
    handPose: PROP_HOLD,
    animation: 'flip',
    usePose: PROP_HOLD,
  },
  table: {
    id: 'table',
    url: '/props/table.glb',
    kind: 'stage',
    license: CC0,
    position: [0.34, 0, 0.18],
    rotationY: -0.35,
    scale: 0.75,
    topY: 0.26,
  },
  phone: {
    id: 'phone',
    url: '/props/phone.glb',
    kind: 'hand',
    license: CC0,
    contact: 0.022,
    lateral: 0.008,
    handPose: 'pose.hold-phone',
    animation: 'raise',
    usePose: 'pose.hold-phone',
    // v6.6：屏幕转向角色（GLB 屏幕法线朝 +Z，绕 Y 转 π）
    yaw: Math.PI,
  },
  flower: {
    id: 'flower',
    url: '/props/flower.glb',
    kind: 'hand',
    license: CC0,
    contact: 0.02,
    lateral: 0.006,
    handPose: 'pose.hold-stem',
    yaw: 0,
    // 花茎原点在底部，抬 2cm 让拳心落在茎中段
    alongY: 0.02,
  },
  pen: {
    id: 'pen',
    url: '/props/pen.glb',
    kind: 'hand',
    license: CC0,
    contact: 0.02,
    lateral: 0.004,
    handPose: PROP_HOLD,
    animation: 'write',
    usePose: 'pose.write',
    yaw: 0.2,
  },
  guitar: {
    id: 'guitar',
    url: '/props/guitar.glb',
    kind: 'hand',
    license: CC0,
    contact: 0.04,
    lateral: 0.01,
    handPose: 'pose.strum',
    hand: 'both',
    animation: 'strum',
    usePose: 'pose.strum',
    yaw: 0.35,
  },
  microphone: {
    id: 'microphone',
    url: '/props/microphone.glb',
    kind: 'hand',
    license: CC0,
    contact: 0.022,
    lateral: 0.006,
    handPose: 'pose.hold-mic',
    animation: 'raise',
    usePose: 'pose.hold-mic',
    yaw: 0.2,
  },
  cushion: {
    id: 'cushion',
    url: '/props/cushion.glb',
    kind: 'stage',
    license: CC0,
    position: [-0.3, 0, -0.12],
    rotationY: 0.25,
  },
  lamp: {
    id: 'lamp',
    url: '/props/lamp.glb',
    kind: 'stage',
    license: CC0,
    position: [-0.42, 0, -0.2],
    rotationY: 0.4,
  },
  stool: {
    id: 'stool',
    url: '/props/stool.glb',
    kind: 'stage',
    license: CC0,
    position: [0.3, 0, 0.08],
    rotationY: 0.2,
    scale: 0.9,
  },
  // v6.8：站立伏案场景组（桌面高度与 pose.desk-* 的手落点对齐）
  desk: {
    id: 'desk',
    url: '/props/desk.glb',
    kind: 'stage',
    license: CC0,
    position: [0, 0, 0.3],
    rotationY: 0,
    topY: 0.955,
  },
  laptop: {
    id: 'laptop',
    url: '/props/laptop.glb',
    kind: 'stage',
    license: CC0,
    // 放在桌面上，屏幕朝角色（GLB 屏幕朝 -Z）
    position: [0, 0.955, 0.34],
    rotationY: 0,
    scale: 0.72,
  },
  papers: {
    id: 'papers',
    url: '/props/papers.glb',
    kind: 'stage',
    license: CC0,
    position: [-0.2, 0.955, 0.27],
    rotationY: 0.18,
    scale: 0.9,
  },
};

export const PROP_IDS = Object.keys(PROPS);
