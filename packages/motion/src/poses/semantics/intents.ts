/**
 * 手臂意图常量：世界方向与掌心法线的唯一数值来源（v6.6 收归 motion）。
 *
 * 坐标约定（角色本地、未转身）：+X = 角色左侧，+Y = 上，+Z = 面朝方向。
 * 姿势数据只引用意图，手臂求解由运行时 arms/solver 统一完成。
 */
import type { ArmIntent, ArmPair, ArmVec } from '../../contracts';

export type { ArmIntent, ArmPair, ArmVec } from '../../contracts';

/** v6.6：两对手臂意图按 t 插值，供动作过渡段使用（纯数据，不含求解） */
export function lerpArmPair(from: ArmPair, to: ArmPair, t: number): ArmPair {
  const mix = (a: ArmVec, b: ArmVec): ArmVec => [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
  const mixIntent = (a: ArmIntent, b: ArmIntent): ArmIntent => {
    const palm = a.palm && b.palm ? mix(a.palm, b.palm) : a.palm ?? b.palm;
    return {
      upper: mix(a.upper, b.upper),
      lower: mix(a.lower, b.lower),
      ...(palm ? { palm } : {}),
    };
  };
  return { left: mixIntent(from.left, to.left), right: mixIntent(from.right, to.right) };
}

/** v6.6：左右镜像意图，避免新增动作时手抄两份数值漂移 */
export function mirrorIntent(intent: ArmIntent): ArmIntent {
  const flip = (v: ArmVec): ArmVec => [-v[0], v[1], v[2]];
  return {
    upper: flip(intent.upper),
    lower: flip(intent.lower),
    ...(intent.palm ? { palm: flip(intent.palm) } : {}),
  };
}

/** 掌心朝身体中线（左右镜像），略向前 */
export function palmInward(side: 'left' | 'right'): ArmVec {
  return [side === 'left' ? -1 : 1, 0, 0.35];
}

const PALM_DOWN: ArmVec = [0, -1, 0.15];
const PALM_UP: ArmVec = [0, 1, 0.15];
const PALM_FORWARD: ArmVec = [0, -0.1, 1];

/** 自然垂臂：待机 / 手势退出基准 */
export const HANG: ArmPair = {
  left: {
    upper: [0.26, -1, 0.04],
    lower: [0.03, -1, 0.1],
    palm: palmInward('left'),
  },
  right: {
    upper: [-0.26, -1, 0.04],
    lower: [-0.03, -1, 0.1],
    palm: palmInward('right'),
  },
};

/** 伏案撑桌：双手前伸到桌面、收窄到键盘宽度，掌心朝下 */
export const LEAN_DESK: ArmPair = {
  left: {
    upper: [0.12, -0.6, 0.6],
    lower: [-0.05, -0.2, 0.97],
    palm: PALM_DOWN,
  },
  right: {
    upper: [-0.12, -0.6, 0.6],
    lower: [0.05, -0.2, 0.97],
    palm: PALM_DOWN,
  },
};

/** 鞠躬：大臂自然下垂附近，小臂略前摆 */
export const BOW: ArmPair = {
  left: {
    upper: [0.2, -0.95, 0.2],
    lower: [0.05, -0.95, 0.3],
    palm: palmInward('left'),
  },
  right: {
    upper: [-0.2, -0.95, 0.2],
    lower: [-0.05, -0.95, 0.3],
    palm: palmInward('right'),
  },
};

/** 叉腰：虎口贴腰，掌心朝内下 */
export const HANDS_ON_HIPS: ArmPair = {
  left: {
    upper: [0.26, -1, 0],
    lower: [-0.22, -0.9, 0.08],
    palm: [-1, -0.2, -0.2],
  },
  right: {
    upper: [-0.26, -1, 0],
    lower: [0.22, -0.9, 0.08],
    palm: [1, -0.2, -0.2],
  },
};

/** v6.6 抱臂：肘外张到胸侧、前臂横向交叠在胸前，掌心朝下 */
export const CROSSED_ARMS: ArmPair = {
  left: {
    upper: [0.55, -0.45, 0.2],
    lower: [-0.98, 0.05, 0.3],
    palm: [0, -1, 0.15],
  },
  right: {
    upper: [-0.55, -0.45, 0.2],
    lower: [0.98, 0.05, 0.02],
    palm: [0, -1, 0.15],
  },
};

/** v6.6 护头：肘外张、双手抬到头侧，掌心朝内 */
export const GUARD_HEAD: ArmPair = {
  left: {
    upper: [0.5, 0.1, 0.1],
    lower: [-0.35, 0.75, 0.2],
    palm: [-0.85, 0.1, 0.25],
  },
  right: {
    upper: [-0.5, 0.1, 0.1],
    lower: [0.35, 0.75, 0.2],
    palm: [0.85, 0.1, 0.25],
  },
};

/** 托腮（仅右手）：前臂上折，掌心朝向面部 */
export const CHIN_REST_RIGHT: ArmIntent = {
  upper: [-0.12, -0.95, 0.2],
  lower: [0.18, 0.92, 0.4],
  palm: [0.2, 0.15, -0.95],
};

/** 持杯（仅右手）：手抬到髋前，掌心朝前，杯身落在掌前 */
export const PROP_HOLD_RIGHT: ArmIntent = {
  upper: [-0.35, -0.9, 0.2],
  lower: [0.12, -0.75, 0.65],
  palm: [0, 0, 1],
};

/** v6.6 托杯：前臂前平举、掌心朝上，杯底落在掌心 */
export const CUP_SUPPORT_RIGHT: ArmIntent = {
  upper: [-0.3, -0.9, 0.25],
  lower: [0.12, 0.1, 0.96],
  palm: [0, 1, 0.12],
};

/** v6.6 握花茎：手在胸腹前、掌心朝内，花茎穿过拳心 */
export const STEM_GRIP_RIGHT: ArmIntent = {
  upper: [-0.28, -0.9, 0.25],
  lower: [0.1, 0.35, 0.93],
  palm: palmInward('right'),
};

/** v6.6 看手机：前臂抬到胸腹之间，掌心朝内 */
export const PHONE_HOLD_RIGHT: ArmIntent = {
  upper: [-0.3, -0.88, 0.2],
  lower: [0.15, 0.5, 0.85],
  palm: palmInward('right'),
};

/** v6.6 举麦克风：手抬到嘴前，掌心朝内 */
export const MIC_HOLD_RIGHT: ArmIntent = {
  upper: [-0.22, -0.86, 0.3],
  lower: [0.18, 0.78, 0.6],
  palm: palmInward('right'),
};

/** v6.10 拿水瓶：前臂较直、瓶身竖直，掌心朝内 */
export const BOTTLE_HOLD_RIGHT: ArmIntent = {
  upper: [-0.3, -0.9, 0.22],
  lower: [0.12, 0.62, 0.62],
  palm: palmInward('right'),
};

/** v6.10 握伞：前臂近水平，拳孔轴竖直穿过伞杆；v6.18 掌心朝内偏后，避免伞杆挡住拳形（B-120） */
export const UMBRELLA_HOLD_RIGHT: ArmIntent = {
  upper: [-0.55, -0.82, 0.12],
  lower: [-0.34, -0.3, 0.89],
  palm: [1, 0, -0.25],
};

/** v6.10 持扇：手抬到胸腹之间，扇面朝前 */
export const FAN_HOLD_RIGHT: ArmIntent = {
  upper: [-0.3, -0.86, 0.24],
  lower: [0.22, 0.42, 0.88],
  palm: palmInward('right'),
};

/** v6.10 捏纸/信件：手在胸腹前，拇指与食指捏住纸边 */
export const PAPER_HOLD_RIGHT: ArmIntent = {
  upper: [-0.32, -0.9, 0.2],
  lower: [0.08, -0.35, 0.92],
  palm: palmInward('right'),
};

/** 打哈欠（仅右手）：手背掩口，掌心朝向面部 */
export const YAWN_RIGHT: ArmIntent = {
  upper: [-0.1, -0.9, 0.28],
  lower: [0.12, 0.9, 0.35],
  palm: [0.15, 0.1, -0.95],
};

/** 拥抱：双手环到胸前，掌心相对 */
export const HUG: ArmPair = {
  left: {
    upper: [0.32, -0.88, 0.28],
    lower: [-0.35, 0.12, 0.93],
    palm: [-0.9, 0.05, 0.2],
  },
  right: {
    upper: [-0.32, -0.88, 0.28],
    lower: [0.35, 0.12, 0.93],
    palm: [0.9, 0.05, 0.2],
  },
};

/** 伸懒腰三段路径：垂臂 → 前平举 → 上举 */
export const STRETCH_DOWN: ArmPair = HANG;
export const STRETCH_FORWARD: ArmPair = {
  left: {
    upper: [0.3, -0.15, 0.95],
    lower: [0.25, 0.25, 0.93],
    palm: PALM_DOWN,
  },
  right: {
    upper: [-0.3, -0.15, 0.95],
    lower: [-0.25, 0.25, 0.93],
    palm: PALM_DOWN,
  },
};
export const STRETCH_UP: ArmPair = {
  left: {
    upper: [0.22, 0.9, 0.3],
    lower: [0.18, 0.95, 0.22],
    palm: PALM_FORWARD,
  },
  right: {
    upper: [-0.22, 0.9, 0.3],
    lower: [-0.18, 0.95, 0.22],
    palm: PALM_FORWARD,
  },
};

/** 干饭端碗：双手在胸前，掌心向上 */
export const EAT_HOLD: ArmPair = {
  left: {
    upper: [0.24, -0.92, 0.22],
    lower: [-0.18, 0.12, 0.96],
    palm: [-0.2, 1, 0.1],
  },
  right: {
    upper: [-0.24, -0.92, 0.22],
    lower: [0.18, 0.12, 0.96],
    palm: [0.2, 1, 0.1],
  },
};

/** 干饭送口（仅右手）：前臂抬到嘴边，掌心朝向面部 */
export const EAT_BITE_RIGHT: ArmIntent = {
  upper: [-0.25, -0.85, 0.3],
  lower: [0.12, 0.82, 0.5],
  palm: [0.1, 0.2, -0.97],
};

/** 生气叉腰：双手扶髋，大臂比普通叉腰略外张 */
export const SCOLD_HUFF: ArmPair = {
  left: {
    upper: [0.34, -0.94, 0],
    lower: [-0.26, -0.86, 0.12],
    palm: [-1, -0.25, -0.2],
  },
  right: {
    upper: [-0.34, -0.94, 0],
    lower: [0.26, -0.86, 0.12],
    palm: [1, -0.25, -0.2],
  },
};

/** 悬空垂臂：被拎起时手臂松垂、掌心相对 */
export const LIFT_ARM: ArmPair = {
  left: {
    upper: [0.28, -1, -0.1],
    lower: [0.1, -1, 0.12],
    palm: [-0.9, 0.1, -0.3],
  },
  right: {
    upper: [-0.28, -1, -0.1],
    lower: [-0.1, -1, 0.12],
    palm: [0.9, 0.1, -0.3],
  },
};
