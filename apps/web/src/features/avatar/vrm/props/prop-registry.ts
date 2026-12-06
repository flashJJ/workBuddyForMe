/**
 * v6.10：道具注册数据（从 manifest 拆出，控制单文件行数）。
 *
 * 运行时只认这里的 id；剧本/AI 不能引用未登记资产。
 * 新增道具：先在这里（手持）或 `prop-registry-stage.ts`（场景）登记，
 * 再补 `scripts/avatar/generate-props.mjs` 工厂与 GLB。
 */
import type { PropPairSpec, PropRegistry } from './prop-spec';
import { STAGE_PROPS } from './prop-registry-stage';

/** v6.0 M3：允许成对出现的道具（base 为场景承托，on 为手持道具） */
export const PROP_PAIRS: readonly PropPairSpec[] = [
  { base: 'stool', on: 'guitar' },
  { base: 'table', on: 'teacup' },
  { base: 'cushion', on: 'book' },
];

const PROP_HOLD = 'pose.prop-hold';
const CC0 = 'CC0-1.0' as const;

export const HAND_PROPS: PropRegistry = {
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
    contact: 0.07,
    lateral: 0.014,
    hand: 'both',
    handPose: 'pose.hold-book',
    animation: 'flip',
    usePose: 'pose.hold-book',
    // v6.18：封面朝向角色（GLB 封面法线 +Z，绕 Y 转 π），像正常阅读而不是把封面举给镜头
    yaw: Math.PI,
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
  // v6.10：手持道具（马克杯 / 水瓶 / 伞 / 折扇 / 记事本 / 信件）
  mug: {
    id: 'mug',
    url: '/props/mug.glb',
    kind: 'hand',
    license: CC0,
    contact: 0.03,
    lateral: 0.01,
    handPose: 'pose.hold-cup',
    usePose: 'pose.hold-cup',
    restY: 0,
    placeOffset: [0.07, 0.03],
  },
  bottle: {
    id: 'bottle',
    url: '/props/bottle.glb',
    kind: 'hand',
    license: CC0,
    contact: 0.028,
    lateral: 0.008,
    handPose: 'pose.hold-bottle',
    alongY: 0.12,
    restY: 0,
    placeOffset: [0.07, 0.03],
  },
  umbrella: {
    id: 'umbrella',
    url: '/props/umbrella.glb',
    kind: 'hand',
    license: CC0,
    contact: 0.02,
    lateral: 0.004,
    // v6.18：伞原点在杆底，J 弯把在原点上方 2~7cm；沿杆下移让拳心落到弯把上
    alongY: 0,
    slide: -0.04,
    handPose: 'pose.hold-umbrella',
  },
  fan: {
    id: 'fan',
    url: '/props/fan.glb',
    kind: 'hand',
    license: CC0,
    contact: 0.015,
    lateral: 0.003,
    handPose: 'pose.hold-fan',
    alongY: 0.07,
  },
  notebook: {
    id: 'notebook',
    url: '/props/notebook.glb',
    kind: 'hand',
    license: CC0,
    contact: 0.085,
    lateral: 0.01,
    handPose: PROP_HOLD,
    usePose: PROP_HOLD,
  },
  letter: {
    id: 'letter',
    url: '/props/letter.glb',
    kind: 'hand',
    license: CC0,
    contact: 0.075,
    lateral: 0.008,
    handPose: 'pose.hold-paper',
    usePose: 'pose.hold-paper',
  },
};

export const PROPS: PropRegistry = { ...HAND_PROPS, ...STAGE_PROPS };

export const PROP_IDS = Object.keys(PROPS);
