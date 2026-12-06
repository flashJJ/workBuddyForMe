/**
 * v6.18：舞台可执行的动作/行为 id。
 *
 * 生成期目录与运行时白名单共用同一份常量，避免「生成的剧本引用了舞台不执行的动作」
 * 造成 HUD 降级（B-119）。舞台的腿脚由 VrmStageStance 固定；行为轨道声明腿脚时让位。
 */
export const STAGE_SAFE_MOTIONS: readonly string[] = [
  'motion.nod',
  'motion.nod-double',
  'motion.tilt',
  'motion.glance',
  'motion.shake',
  'motion.look-around',
];

export const STAGE_SAFE_BEHAVIORS: readonly string[] = [
  'behavior.bow',
  'behavior.hands-on-hips',
  'behavior.chin-rest',
  'behavior.hug',
  'behavior.yawn',
  'behavior.eat-rice',
  'behavior.work-focus',
  'behavior.wake',
  'behavior.scold-fat',
  'behavior.head-pat',
];

/** 剧本 cue 可上台的完整动作集：内置手势 + 已登记手臂意图/执行器的表演动作 */
export const SCRIPT_STAGE_MOTIONS: readonly string[] = [
  ...STAGE_SAFE_MOTIONS,
  'motion.clap',
  'motion.palm-up',
  'motion.point',
  'motion.point-left',
  'motion.point-front',
  'motion.salute',
  'motion.think',
  'motion.cover-mouth',
  'motion.offer-hand',
  'motion.tidy-hem',
  'motion.watch',
  'motion.nod-slow',
  'motion.head-tilt-curious',
  'motion.wave-left',
  'motion.shy',
  'motion.stomp',
  'motion.side-stretch',
];
