/**
 * 道具契约类型（S2/S4/S5）：manifest、注册表与资产层共用，避免类型环。
 *
 * v6.10：从 `prop-manifest.ts` 上移，注册表只依赖本文件；manifest 继续转发。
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
  /** 可入座：座面局部高度、臀部中心相对实例原点的 z、角色入座朝向 */
  seat?: {
    /** 道具原始局部座面高度；运行时乘实例 scale 并加实例 y */
    height: number;
    /** 座面中心相对椅子原点的前后偏移；缺省 0 */
    z?: number;
    /** 角色入座后的场景 Y 朝向；缺省与椅子 rotationY 相同 */
    yaw?: number;
    /** 是否有靠背/扶手，仅用于后续动作选择，当前不自动后靠 */
    back?: boolean;
  };
  /** 资产尺度（1 = 原始米制） */
  scale?: number;
  /** hand：朝向修正（绕世界 Y，弧度） */
  yaw?: number;
  /** v6.6 hand：沿世界 Y 抬升（米），把细杆中点送进拳心 */
  alongY?: number;
  /**
   * v6.18 hand：沿道具自身 +Y 滑动（模型空间米，负值 = 道具朝杆底方向下移）。
   * 伞的 GLB 原点在杆底、J 弯把在原点上方 2~7cm；下移让拳心落在弯把上，
   * 而不是握住杆的最底端。
   */
  slide?: number;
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

/** v4.3 M3：内置道具与包内道具共用同一注册表结构 */
export type PropRegistry = Readonly<Record<string, PropSpec>>;
