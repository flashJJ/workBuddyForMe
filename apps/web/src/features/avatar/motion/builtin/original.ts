/**
 * v7.27：随安装包分发的自创动作内置 VRMA 清单。
 *
 * 来源：WorkBuddyForMe 自创（origin self-authored，许可 CC0-1.0），源 JSON 在
 * `scripts/motion/sources/gesture/`；已通过双 rig 无头探针与仓库内工作台预览。
 * 仅登记 preview/story 可用的单次动作，不进入默认待机池（access 不含 idlePool）。
 * 文件位于 apps/web/public/motions/original/，静态 URL 由 directiveMotionUrl 直出。
 * v7.31：追加 tremble（害怕发抖）、ok（OK 手势）、count-fingers（数数）三条。
 * v7.32：追加 nuzzle（依偎/蹭蹭）、sit-down（坐下过渡）、stand-up（站起过渡）三条。
 */
export const ORIGINAL_BUILTIN_LICENSE = {
  id: 'CC0-1.0',
  commercial: 'yes',
  modification: 'yes',
  redistribution: 'yes',
  evidenceRef: 'apps/web/public/motions/original/README.md',
} as const;

type OriginalUsage = 'gesture' | 'reaction';

function originalRecord(
  slug: string,
  name: string,
  file: string,
  checksum: string,
  byteLength: number,
  durationMs: number,
  usage: OriginalUsage,
) {
  return {
    id: `builtin-original-${slug}`,
    canonicalId: `vrma:self.${slug}`,
    name,
    fileRef: `original/${file}`,
    checksum,
    byteLength,
    durationMs,
    sourceKind: 'vrma' as const,
    usage,
    distribution: 'builtin' as const,
    author: 'WorkBuddyForMe',
    license: ORIGINAL_BUILTIN_LICENSE,
    rigCompatibility: {
      vrm0: 'dynamic-passed' as const,
      vrm1: 'dynamic-passed' as const,
      live2d: 'unknown' as const,
    },
    loopQuality: 'not-applicable' as const,
    access: ['preview', 'story'] as const,
    reviewStatus: 'approved' as const,
  };
}

export const BUILTIN_ORIGINAL_RECORDS = [
  originalRecord(
    'gesture.beckon',
    '自创 · 招手/过来',
    'self.gesture.beckon.vrma',
    'c831dab545d14422ed2f6e5f2bcb5ee339ee081994ae8a40f6dd83b5e1aa3e02',
    24792,
    1600,
    'gesture',
  ),
  originalRecord(
    'gesture.please',
    '自创 · 拜托/合掌',
    'self.gesture.please.vrma',
    'cb1417c739e6bf894fca4501ceeaad264c12386fda1eaad28d1bd8bbe42dec32',
    23808,
    2400,
    'gesture',
  ),
  originalRecord(
    'gesture.stop-no',
    '自创 · 伸手制止',
    'self.gesture.stop-no.vrma',
    'eca4e123c13c86c25c9c8df1e40f7d43f215d4d6b92d6b6ada0ac6dff7635e11',
    13384,
    1800,
    'gesture',
  ),
  originalRecord(
    'emotion.dejected',
    '自创 · 低落垂头',
    'self.emotion.dejected.vrma',
    '7fec8a8cb9ec27559493cfece14cd13dd2eb8afce5c3cb50158adc6ab2d3b6e6',
    20576,
    2400,
    'reaction',
  ),
  originalRecord(
    'emotion.tremble',
    '自创 · 害怕发抖',
    'self.emotion.tremble.vrma',
    '67131560693cdb3172e11ac0e3c3db67d1dcedf7968a68537bb934cd36ff4147',
    20540,
    2400,
    'reaction',
  ),
  originalRecord(
    'gesture.ok',
    '自创 · OK 手势',
    'self.gesture.ok.vrma',
    '70abe9c9d170b5c1e7081d9502f84232b1aababcf0d3c9b4c48ba80497508101',
    20972,
    2000,
    'gesture',
  ),
  originalRecord(
    'gesture.count-fingers',
    '自创 · 数数',
    'self.gesture.count-fingers.vrma',
    '34da1f4b32464212ca1a4bd82ad8495c5232ec289849b91358cef0d4e3353249',
    31824,
    3000,
    'gesture',
  ),
  originalRecord(
    'emotion.nuzzle',
    '自创 · 依偎/蹭蹭',
    'self.emotion.nuzzle.vrma',
    '1c9ddbe50b267d10f92f7742699768cd7ab003dde328b67ae6777ade8a458258',
    21556,
    2600,
    'reaction',
  ),
  originalRecord(
    'posture.sit-down',
    '自创 · 坐下（过渡）',
    'self.posture.sit-down.vrma',
    '1160b6cd2999ffd24c9040f06f01b770ea01b73af7d817575653ef0ca689240a',
    23304,
    2200,
    'gesture',
  ),
  originalRecord(
    'posture.stand-up',
    '自创 · 站起（过渡）',
    'self.posture.stand-up.vrma',
    'f57b6c1eed8ea38266963a1c4d76e97c3e618bdde3831f61515e3c1f53e1c3fa',
    21944,
    2000,
    'gesture',
  ),
] as const;
