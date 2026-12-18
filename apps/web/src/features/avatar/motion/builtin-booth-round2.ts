/**
 * v7.71 U3-4b：BOOTH CC0 追加批次精选 21 条内置 VRMA 清单。
 *
 * 来源：BOOTH 9262554（長生万屋，14 条）、6412084（sashii，4 条）、7861818（sashii，3 条）；
 * 三包均为 CC0-1.0，动态评审 VRM0/VRM1 均通过；access 仅 preview/story，不进默认待机池。
 * 文件位于 apps/web/public/motions/booth/，静态 URL 由 directiveMotionUrl 直出。
 */
const CC0_LICENSE = {
  id: 'CC0-1.0',
  commercial: 'yes',
  modification: 'yes',
  redistribution: 'yes',
  evidenceRef: 'apps/web/public/motions/booth/README.md',
} as const;

type Round2Pack = '9262554' | '6412084' | '7861818';
type Round2Usage = 'gesture' | 'reaction' | 'story' | 'locomotion';

const PACKS: Record<Round2Pack, { sourceUrl: string; author: string }> = {
  9262554: {
    sourceUrl: 'https://booth.pm/ja/items/9262554',
    author: '長生万屋（ながいきよろずや）',
  },
  6412084: { sourceUrl: 'https://booth.pm/ja/items/6412084', author: 'sashii' },
  7861818: { sourceUrl: 'https://booth.pm/ja/items/7861818', author: 'sashii' },
};

function round2Record(
  pack: Round2Pack,
  slug: string,
  name: string,
  file: string,
  checksum: string,
  byteLength: number,
  durationMs: number,
  usage: Round2Usage,
) {
  const source = PACKS[pack];
  return {
    id: `builtin-${slug}`,
    canonicalId: `vrma:${slug}`,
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

export const BUILTIN_BOOTH_ROUND2_RECORDS = [
  round2Record('9262554', 'booth-r2-926-explain', 'BOOTH · 解释说明', 'r2_926_explain.vrma', '6f0363dbd85b0c8395a99b849327366ba25505d4c3731b82b2dda47b0705ce1c', 151200, 7950, 'gesture'),
  round2Record('9262554', 'booth-r2-926-shy', 'BOOTH · 害羞站立', 'r2_926_shy.vrma', '6133564d4020c634c959d252a817a4cfe42a9048e0491e1490e14dfba427678d', 200164, 10950, 'gesture'),
  round2Record('9262554', 'booth-r2-926-bow', 'BOOTH · 礼貌鞠躬', 'r2_926_bow.vrma', '14c43044e2573ee6ed50ba8cda851cb78908ce6d0461ede2e44b7409768f3e96', 248608, 13950, 'reaction'),
  round2Record('9262554', 'booth-r2-926-wave', 'BOOTH · 开心挥手', 'r2_926_wave.vrma', '1104e609e8fbc3580149af21ff48a575f3041cdaf96d1e79c29fd7e7d52082f6', 151184, 7950, 'gesture'),
  round2Record('9262554', 'booth-r2-926-clap', 'BOOTH · 拍手', 'r2_926_clap.vrma', 'ba80d23571603b081c52e7fb91e9c9407b58cdf1a66a44340ee015213c9924cc', 261496, 10950, 'reaction'),
  round2Record('9262554', 'booth-r2-926-heart', 'BOOTH · 比心', 'r2_926_heart.vrma', '51e26723ee8849554e5b84614e75ef0141909bcbe3dbecebbce7c9b00c9672b5', 151696, 7950, 'gesture'),
  round2Record('9262554', 'booth-r2-926-surprise', 'BOOTH · 惊讶捂嘴', 'r2_926_surprise.vrma', '0f522255cddc72bf72ef5da61328e1bf08666915536a0d83d79b47b06a51fadc', 200168, 10950, 'reaction'),
  round2Record('9262554', 'booth-r2-926-cheer', 'BOOTH · 加油握拳', 'r2_926_cheer.vrma', '3747ebe4dfdec27b8ee7c3ac03419f3f210bbd38eafdadb074343dcbd5ce7398', 151696, 7950, 'reaction'),
  round2Record('9262554', 'booth-r2-926-sit-nod', 'BOOTH · 坐地点头', 'r2_926_sit_nod.vrma', '9af48a17a09abb2a2762b30e96262b3e4395ff9016a59717282f6c3404824857', 151696, 7950, 'gesture'),
  round2Record('9262554', 'booth-r2-926-sit-smile', 'BOOTH · 坐地微笑', 'r2_926_sit_smile.vrma', 'e2b2fd5a8875d796c4ad48328b2a4850962113bba7959fa335bd108cd2528452', 200160, 10950, 'gesture'),
  round2Record('9262554', 'booth-r2-926-dance-soft', 'BOOTH · 轻柔舞步', 'r2_926_dance_soft.vrma', 'b6b0ca101c066d01cc86b1847be3547d2b5d4562a2f31c573ff2594dd5d109b5', 217020, 8000, 'story'),
  round2Record('9262554', 'booth-r2-926-dance-upbeat', 'BOOTH · 轻快舞蹈', 'r2_926_dance_upbeat.vrma', 'd305e4b02110ad1fe2e32ab48657ab3a67b07e6c41e1a2fc63a37b967e48ddc3', 217020, 8000, 'story'),
  round2Record('9262554', 'booth-r2-926-walk', 'BOOTH · 轻快漫步', 'r2_926_walk.vrma', '8f7b7c42b6cf606f14d14cdeefd4ab342c33c370de4891f617ebdd664267accc', 207952, 8000, 'locomotion'),
  round2Record('9262554', 'booth-r2-926-run', 'BOOTH · 快速奔跑', 'r2_926_run.vrma', 'd2b0b5ae8a4d0a3ae43586cf1a055cd130af1b77d50ee1c4536411cc234d7a1b', 143368, 5000, 'locomotion'),
  round2Record('6412084', 'booth-r2-641-wave', 'BOOTH · 挥手 (Sachi)', 'r2_641_wave.vrma', 'f707a4e24ac5a5218bbdb4947a084e34ee84f1f1dbfd858644f41fa6ff814f2c', 235648, 7458, 'gesture'),
  round2Record('6412084', 'booth-r2-641-point', 'BOOTH · 指向 (Sachi)', 'r2_641_point.vrma', 'cd7365b620609509f523f9ed79e66e3c477c7210c662d2c47f08485a9ad256ec', 288040, 9542, 'gesture'),
  round2Record('6412084', 'booth-r2-641-happy', 'BOOTH · 开心 (Sachi)', 'r2_641_happy.vrma', 'be12aaf0d8e34061e2e308a4aacf3f7ab9cb8d66c18b3ba84939136c5d68e87f', 362484, 12458, 'reaction'),
  round2Record('6412084', 'booth-r2-641-idle', 'BOOTH · 手作待机 (Sachi)', 'r2_641_idle.vrma', '5ed6c016df035b21daaefe64751e1356387c6a33693d31366b0912ac7566ea92', 95888, 7967, 'gesture'),
  round2Record('7861818', 'booth-r2-786-run', 'BOOTH · 短跑步幅', 'r2_786_run.vrma', 'eb3045b9fba8f900f0fe538fc66dae6796e4f4bec03a403c33994086dfa77fff', 55548, 500, 'locomotion'),
  round2Record('7861818', 'booth-r2-786-slowrun', 'BOOTH · 慢跑步幅', 'r2_786_slowrun.vrma', '54fff21bbbbbe6364dc812f39dd849eadb61de3888b556580143d386592d17e5', 48864, 708, 'locomotion'),
  round2Record('7861818', 'booth-r2-786-walk', 'BOOTH · 踏步走幅', 'r2_786_walk.vrma', '51c4158488a86a6bb99b978fb4d269e1798f9749bceaf0420473bae413fc3271', 66604, 767, 'locomotion'),
] as const;
