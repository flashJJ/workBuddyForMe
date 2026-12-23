/**
 * v7.28：缺口表 §4 评估可内置的 BOOTH CC0 候选 7 条内置 VRMA 清单。
 *
 * 来源：BOOTH 9262554（長生万屋，5 条）与 6412084（sashii，2 条）；均 CC0-1.0，
 * 原文件内容未修改（SHA-256 与 U3 台账/round2 inventory 一致），动态评审 VRM0/VRM1 通过。
 * access 仅 preview/story，不进入默认待机池；文件位于 apps/web/public/motions/booth/。
 */
const CC0_LICENSE = {
  id: 'CC0-1.0',
  commercial: 'yes',
  modification: 'yes',
  redistribution: 'yes',
  evidenceRef: 'apps/web/public/motions/booth/README.md',
} as const;

type Round3Pack = '9262554' | '6412084';
type Round3Usage = 'gesture' | 'reaction' | 'story';

const PACKS: Record<Round3Pack, { sourceUrl: string; author: string }> = {
  9262554: {
    sourceUrl: 'https://booth.pm/ja/items/9262554',
    author: '長生万屋（ながいきよろずや）',
  },
  6412084: {
    sourceUrl: 'https://booth.pm/ja/items/6412084',
    author: 'sashii',
  },
};

function round3Record(
  pack: Round3Pack,
  slug: string,
  name: string,
  file: string,
  checksum: string,
  byteLength: number,
  durationMs: number,
  usage: Round3Usage,
) {
  const source = PACKS[pack];
  return {
    id: `builtin-booth-r3-${slug}`,
    canonicalId: `vrma:booth-r3-${slug}`,
    name,
    fileRef: `booth/${file}`,
    checksum,
    byteLength,
    durationMs,
    sourceKind: 'vrma' as const,
    usage,
    distribution: 'builtin' as const,
    sourceUrl: source.sourceUrl,
    author: source.author,
    license: CC0_LICENSE,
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

export const BUILTIN_BOOTH_ROUND3_RECORDS = [
  round3Record('9262554', 'spin', 'BOOTH · 原地转圈', 'r3_926_spin.vrma', 'eb0ab0382eec3b35dddf4f472946c03ea592af42583335f2b98a18fb482ffea4', 200160, 10950, 'story'),
  round3Record('9262554', 'jump-clap', 'BOOTH · 蹦跳拍手', 'r3_926_jump-clap.vrma', 'b27384f3d8bf55ebc901a3b6c15cc6895ebf70da5619a65f187910d0f4bee94e', 260996, 10950, 'reaction'),
  round3Record('9262554', 'shy-scratch', 'BOOTH · 挠头害羞', 'r3_926_shy-scratch.vrma', 'ecb8c6ebbe2a20db3bb058ffaac7e331b43c57825127bfa1f75b96ded7b9c59c', 200160, 10950, 'gesture'),
  round3Record('9262554', 'wave-both', 'BOOTH · 双手挥手', 'r3_926_wave-both.vrma', '05bb45197b82aa01b5d0bc4a8345cb04b5f7abbe316470573ffe783e2abe1b55', 200160, 10950, 'gesture'),
  round3Record('9262554', 'look-around', 'BOOTH · 张望寻找', 'r3_926_look-around.vrma', 'd74dc586c113efc1844c8299621fa33123c8f51eb5afb9134ed6fb07e9cf7cc8', 296508, 16950, 'gesture'),
  round3Record('6412084', 'airplane01', 'BOOTH · 飞机手势 1', 'r3_641_airplane01.vrma', '5068042ca5b5f8d0bca0d2d3511d58612c3e4900bf53b577faf6c41cdee6f757', 309480, 10375, 'gesture'),
  round3Record('6412084', 'airplane02', 'BOOTH · 飞机手势 2', 'r3_641_airplane02.vrma', '6a8dd04f6a0b4f071d881df1fce68e116dc4c5c1d651f5a5585a91cfa4037ccd', 235656, 7458, 'gesture'),
] as const;
