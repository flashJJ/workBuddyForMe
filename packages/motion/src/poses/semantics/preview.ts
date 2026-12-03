/**
 * v6.7：可独立预览的姿势白名单。
 *
 * 只收录「不依赖 seat / root / 道具也能站得住」的姿势；
 * 打字轻点、捏页、重心压左/右等内部帧不单独暴露。
 */
export const PREVIEW_POSES: readonly string[] = [
  // 站姿与身体
  'pose.arms-hang',
  'pose.idle-body',
  'pose.stance-weight-left',
  'pose.stance-weight-right',
  'pose.stance-hands-front',
  'pose.stance-arms-crossed',
  'pose.stance-hands-pocket',
  'pose.stance-stretch-up',
  'pose.stance-lean-wall',
  'pose.stance-tiptoe',
  'pose.shy',
  'pose.scold-huff',
  // 桌边（v6.7）
  'pose.desk-type',
  'pose.desk-read',
  'pose.desk-page',
  'pose.desk-think',
  'pose.desk-reach',
  'pose.desk-look',
  'pose.desk-rest',
  'pose.desk-sip',
  // 手势
  'pose.wave-raised',
  'pose.wave-out',
  'pose.wave-in',
  'pose.palm-up',
  'pose.point-front',
  'pose.point-left',
  'pose.point-right',
  'pose.clap',
  'pose.clap-open',
  'pose.offer-hand',
  // 社交与情绪
  'pose.bow',
  'pose.hands-on-hips',
  'pose.chin-rest',
  'pose.yawn',
  'pose.hug',
  'pose.salute',
];

const PREVIEW_SET = new Set(PREVIEW_POSES);

/** 该姿势是否适合直接出现在预览菜单 */
export function isPreviewPose(id: string): boolean {
  return PREVIEW_SET.has(id);
}
