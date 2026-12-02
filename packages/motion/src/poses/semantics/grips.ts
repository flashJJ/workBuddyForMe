import type { HandShapeName } from '../hands';
import {
  CUP_SUPPORT_RIGHT,
  MIC_HOLD_RIGHT,
  PHONE_HOLD_RIGHT,
  PROP_HOLD_RIGHT,
  STEM_GRIP_RIGHT,
  mirrorIntent,
  type ArmIntent,
} from './intents';

/**
 * v6.6：持物 grip 组件（收归 motion）。
 *
 * 一个 grip = 手臂意图 + 手型 + 道具锚点（manifest 负责）+ 朝向（manifest 负责）。
 * 道具不再共用一个「端杯」姿势；新增道具时先在这里选/加 grip，再在 manifest 挂 poseId。
 */
export interface PropGripSpec {
  /** 持物执行器 id（pose.hold-* / pose.prop-hold）；manifest.handPose 指向它 */
  poseId: string;
  /** 主手：both 时主挂右手，姿势同时接管双臂 */
  hand: 'left' | 'right' | 'both';
  right: ArmIntent;
  left: ArmIntent;
  handShape: HandShapeName;
}

function mirrored(right: ArmIntent): Pick<PropGripSpec, 'right' | 'left'> {
  return { right, left: mirrorIntent(right) };
}

export const PROP_GRIPS = {
  /** 掌心朝上托住：茶杯、小碟 */
  cup: {
    poseId: 'pose.hold-cup',
    hand: 'right',
    ...mirrored(CUP_SUPPORT_RIGHT),
    handShape: 'support',
  },
  /** 握拳握柄：花茎、细杆 */
  stem: {
    poseId: 'pose.hold-stem',
    hand: 'right',
    ...mirrored(STEM_GRIP_RIGHT),
    handShape: 'stem-grip',
  },
  /** 掌心朝内持屏：手机 */
  phone: {
    poseId: 'pose.hold-phone',
    hand: 'right',
    ...mirrored(PHONE_HOLD_RIGHT),
    handShape: 'cup-hold',
  },
  /** 握拳举杆：麦克风 */
  mic: {
    poseId: 'pose.hold-mic',
    hand: 'right',
    ...mirrored(MIC_HOLD_RIGHT),
    handShape: 'stem-grip',
  },
  /** 通用端持：旧剧本/旧内容包的兼容路径 */
  generic: {
    poseId: 'pose.prop-hold',
    hand: 'right',
    ...mirrored(PROP_HOLD_RIGHT),
    handShape: 'cup-hold',
  },
} satisfies Readonly<Record<string, PropGripSpec>>;

export const HOLD_GRIP_BY_POSE: Readonly<Record<string, PropGripSpec>> = Object.fromEntries(
  Object.values(PROP_GRIPS).map((grip) => [grip.poseId, grip]),
);

export function gripForPose(poseId: string): PropGripSpec | undefined {
  return HOLD_GRIP_BY_POSE[poseId];
}

/** 行为占用该侧手臂时只补手型的姿势 id */
export function gripPoseForHand(side: 'left' | 'right', shape: HandShapeName): string {
  return `pose.hand-${side}-${shape}`;
}
