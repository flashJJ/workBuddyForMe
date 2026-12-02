import type { ArmIntent, ArmPair, ArmVec } from '../../contracts';
import { mirrorIntent } from './intents';

/**
 * v6.7：桌边动作组的手臂意图。
 *
 * 全部按「站立伏案」设计：桌面高度由手部落点反推，v6.8 的课桌再对齐这套数值。
 * 坐标约定与 `intents.ts` 一致：+X = 角色左侧，+Y = 上，+Z = 面朝方向。
 */

const PALM_DOWN: ArmVec = [0, -1, 0.18];
const PALM_UP: ArmVec = [0, 1, 0.15];

/** 右臂镜像成左臂；桌边动作左右对称时用 */
function pair(right: ArmIntent): ArmPair {
  return { right, left: mirrorIntent(right) };
}

/** 打字：大臂前下，前臂近水平，双手落在键盘宽度、掌心朝下 */
export const DESK_TYPE = pair({
  upper: [-0.22, -0.78, 0.42],
  lower: [0.04, -0.18, 0.98],
  palm: PALM_DOWN,
});

/** 看纸：左手压纸、右手捏页，头略低 */
export const DESK_READ: ArmPair = {
  left: {
    upper: [0.22, -0.72, 0.42],
    lower: [-0.04, -0.45, 0.9],
    palm: PALM_DOWN,
  },
  right: {
    upper: [-0.2, -0.66, 0.45],
    lower: [0.08, -0.08, 0.99],
    palm: [0.15, -0.9, 0.35],
  },
};

/** 翻页：右手抬高一点，指腹捏住页角 */
export const DESK_PAGE: ArmPair = {
  left: DESK_READ.left,
  right: {
    upper: [-0.2, -0.55, 0.55],
    lower: [0.1, 0.12, 0.98],
    palm: [0.2, -0.6, 0.7],
  },
};

/** 托腮思考：右肘落在桌面高度，前臂折回托住下巴；左手仍搭在桌面 */
export const DESK_THINK: ArmPair = {
  left: DESK_TYPE.left,
  right: {
    upper: [-0.16, -0.7, 0.48],
    lower: [0.16, 0.86, 0.42],
    palm: [0.2, 0.15, -0.95],
  },
};

/** 够桌角：右臂前伸，肩不耸 */
export const DESK_REACH: ArmPair = {
  left: DESK_TYPE.left,
  right: {
    upper: [-0.2, -0.52, 0.72],
    lower: [0.05, -0.22, 0.97],
    palm: PALM_DOWN,
  },
};

/** 看屏幕：左手搭桌、右手搭鼠标，头略抬 */
export const DESK_LOOK: ArmPair = {
  left: DESK_TYPE.left,
  right: {
    upper: [-0.26, -0.74, 0.4],
    lower: [0.12, -0.32, 0.9],
    palm: PALM_DOWN,
  },
};

/** 离桌放松：回到垂臂，脊柱直起 */
export const DESK_REST = pair({
  upper: [-0.26, -0.98, 0.06],
  lower: [-0.03, -0.98, 0.12],
  palm: [1, 0, 0.35],
});

/** 拿杯：右手从桌面托起杯子，手掌朝上 */
export const DESK_SIP: ArmPair = {
  left: DESK_TYPE.left,
  right: {
    upper: [-0.3, -0.82, 0.3],
    lower: [0.12, -0.12, 0.98],
    palm: PALM_UP,
  },
};

/** 喝一口：右手抬到嘴边，杯身保持竖直；掌心朝身体中线，避免与前臂平行 */
export const DESK_SIP_DRINK: ArmPair = {
  left: DESK_TYPE.left,
  right: {
    upper: [-0.24, -0.86, 0.3],
    lower: [0.2, 0.72, 0.5],
    palm: [1, 0.1, 0.35],
  },
};

/** 桌边重心转移：双手仍在桌面，只挪髋与脊柱 */
export const DESK_SHIFT = DESK_TYPE;

/** 姿势 id → 手臂意图；由 `pose-intents.ts` 合并进唯一的映射表 */
export const DESK_POSE_ARM_INTENTS: Readonly<Record<string, ArmPair>> = {
  'pose.desk-type': DESK_TYPE,
  'pose.desk-type-tap': DESK_TYPE,
  'pose.desk-read': DESK_READ,
  'pose.desk-page': DESK_PAGE,
  'pose.desk-think': DESK_THINK,
  'pose.desk-reach': DESK_REACH,
  'pose.desk-look': DESK_LOOK,
  'pose.desk-rest': DESK_REST,
  'pose.desk-sip': DESK_SIP,
  'pose.desk-sip-drink': DESK_SIP_DRINK,
  'pose.desk-shift-left': DESK_SHIFT,
  'pose.desk-shift-right': DESK_SHIFT,
};
