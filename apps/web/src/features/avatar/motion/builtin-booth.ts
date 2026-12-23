/**
 * v7.71 U3-4 / U3-4b 及后续：随安装包分发的内置 VRMA 清单。
 *
 * BOOTH CC0：BOOTH 5527394（U3-4，8 条，へすい/rerofumi）+ BOOTH 9262554 / 6412084 / 7861818
 * （U3-4b 精选 21 条，長生万屋 / sashii）。
 * 自创原创：3 条由 scripts/motion/pilots 关键帧经 procedural-to-vrma 烘焙（CC0，origin=self-authored）。
 * 仅登记已通过双 rig 动态评审并确认的片段；不进入默认待机池（access 不含 idlePool）。
 * 文件位于 apps/web/public/motions/{booth,original}/，静态 URL 由 directiveMotionUrl 直出。
 */
import { BUILTIN_BOOTH_ROUND2_RECORDS } from './builtin-booth-round2';

export const BOOTH_BUILTIN_PREFIX = 'booth/';
export const BOOTH_BUILTIN_SOURCE_URL = 'https://booth.pm/ja/items/5527394';
export const BOOTH_BUILTIN_AUTHOR = 'へすい/rerofumi';
export const BOOTH_BUILTIN_LICENSE = {
  id: 'CC0-1.0',
  commercial: 'yes',
  modification: 'yes',
  redistribution: 'yes',
  evidenceRef: 'apps/web/public/motions/booth/README.md',
} as const;

/** 以 `motionAssets` 扁平行形状提供：projectUnifiedMotionCatalog 可据此产出完整 descriptor + fileRef。 */
const BOOTH_ROUND1_RECORDS = [
  {
    id: 'builtin-booth-001_motion_pose',
    canonicalId: 'vrma:booth-001_motion_pose',
    name: 'BOOTH · 姿势移动',
    fileRef: 'booth/001_motion_pose.vrma',
    checksum: 'e3b06f78b21df2fe1f26d80dd1826fd47941a891d44b46a6197f8a87de05ff2c',
    byteLength: 521156,
    durationMs: 19967,
    sourceKind: 'vrma',
    usage: 'gesture',
    distribution: 'builtin',
    sourceUrl: BOOTH_BUILTIN_SOURCE_URL,
    author: BOOTH_BUILTIN_AUTHOR,
    license: BOOTH_BUILTIN_LICENSE,
    rigCompatibility: { vrm0: 'dynamic-passed', vrm1: 'dynamic-passed', live2d: 'unknown' },
    loopQuality: 'not-applicable',
    access: ['preview', 'story'],
    reviewStatus: 'approved',
  },
  {
    id: 'builtin-booth-002_dogeza',
    canonicalId: 'vrma:booth-002_dogeza',
    name: 'BOOTH · 土下座',
    fileRef: 'booth/002_dogeza.vrma',
    checksum: 'fdc0cdeca81c8130c8fd4c257cae4392c58f48e3b016fe2db696b6d40823f504',
    byteLength: 204992,
    durationMs: 7300,
    sourceKind: 'vrma',
    usage: 'reaction',
    distribution: 'builtin',
    sourceUrl: BOOTH_BUILTIN_SOURCE_URL,
    author: BOOTH_BUILTIN_AUTHOR,
    license: BOOTH_BUILTIN_LICENSE,
    rigCompatibility: { vrm0: 'dynamic-passed', vrm1: 'dynamic-passed', live2d: 'unknown' },
    loopQuality: 'not-applicable',
    access: ['preview', 'story'],
    reviewStatus: 'approved',
  },
  {
    id: 'builtin-booth-003_humidai',
    canonicalId: 'vrma:booth-003_humidai',
    name: 'BOOTH · 踏台升降',
    fileRef: 'booth/003_humidai.vrma',
    checksum: '62c3f543c0386feadf475d81f5d6a77f7dd21cd638892d1e0fed811cd9dedd5f',
    byteLength: 79256,
    durationMs: 2267,
    sourceKind: 'vrma',
    usage: 'gesture',
    distribution: 'builtin',
    sourceUrl: BOOTH_BUILTIN_SOURCE_URL,
    author: BOOTH_BUILTIN_AUTHOR,
    license: BOOTH_BUILTIN_LICENSE,
    rigCompatibility: { vrm0: 'dynamic-passed', vrm1: 'dynamic-passed', live2d: 'unknown' },
    loopQuality: 'not-applicable',
    access: ['preview', 'story'],
    reviewStatus: 'approved',
  },
  {
    id: 'builtin-booth-004_hello_1',
    canonicalId: 'vrma:booth-004_hello_1',
    name: 'BOOTH · 等待与打招呼',
    fileRef: 'booth/004_hello_1.vrma',
    checksum: 'bde5b9d83745ad520b64ff13c05fa640185dc8ba42f76392e16404572de7c3e3',
    byteLength: 416320,
    durationMs: 15767,
    sourceKind: 'vrma',
    usage: 'gesture',
    distribution: 'builtin',
    sourceUrl: BOOTH_BUILTIN_SOURCE_URL,
    author: BOOTH_BUILTIN_AUTHOR,
    license: BOOTH_BUILTIN_LICENSE,
    rigCompatibility: { vrm0: 'dynamic-passed', vrm1: 'dynamic-passed', live2d: 'unknown' },
    loopQuality: 'not-applicable',
    access: ['preview', 'story'],
    reviewStatus: 'approved',
  },
  {
    id: 'builtin-booth-005_smartphone',
    canonicalId: 'vrma:booth-005_smartphone',
    name: 'BOOTH · 玩手机',
    fileRef: 'booth/005_smartphone.vrma',
    checksum: '54a37ca48a1d4ffb60cfc539013f59fecd48d93375b2069c6c35b5e9f416b726',
    byteLength: 281528,
    durationMs: 10367,
    sourceKind: 'vrma',
    usage: 'story',
    distribution: 'builtin',
    sourceUrl: BOOTH_BUILTIN_SOURCE_URL,
    author: BOOTH_BUILTIN_AUTHOR,
    license: BOOTH_BUILTIN_LICENSE,
    rigCompatibility: { vrm0: 'dynamic-passed', vrm1: 'dynamic-passed', live2d: 'unknown' },
    loopQuality: 'not-applicable',
    access: ['preview', 'story'],
    reviewStatus: 'approved',
  },
  {
    id: 'builtin-booth-006_drinkwater',
    canonicalId: 'vrma:booth-006_drinkwater',
    name: 'BOOTH · 喝水',
    fileRef: 'booth/006_drinkwater.vrma',
    checksum: 'ba56122fecb5014f019096dcd014c0c35f1d560dcb0f6b1d55d3d66e5d69740c',
    byteLength: 613560,
    durationMs: 23667,
    sourceKind: 'vrma',
    usage: 'story',
    distribution: 'builtin',
    sourceUrl: BOOTH_BUILTIN_SOURCE_URL,
    author: BOOTH_BUILTIN_AUTHOR,
    license: BOOTH_BUILTIN_LICENSE,
    rigCompatibility: { vrm0: 'dynamic-passed', vrm1: 'dynamic-passed', live2d: 'unknown' },
    loopQuality: 'not-applicable',
    access: ['preview', 'story'],
    reviewStatus: 'approved',
  },
  {
    id: 'builtin-booth-007_gekirei',
    canonicalId: 'vrma:booth-007_gekirei',
    name: 'BOOTH · 鼓励',
    fileRef: 'booth/007_gekirei.vrma',
    checksum: '88123be97c20633b926b911c1904aae3cdc790c5416b39788b753749ba087afb',
    byteLength: 559496,
    durationMs: 21500,
    sourceKind: 'vrma',
    usage: 'story',
    distribution: 'builtin',
    sourceUrl: BOOTH_BUILTIN_SOURCE_URL,
    author: BOOTH_BUILTIN_AUTHOR,
    license: BOOTH_BUILTIN_LICENSE,
    rigCompatibility: { vrm0: 'dynamic-passed', vrm1: 'dynamic-passed', live2d: 'unknown' },
    loopQuality: 'not-applicable',
    access: ['preview', 'story'],
    reviewStatus: 'approved',
  },
  {
    id: 'builtin-booth-008_gatan',
    canonicalId: 'vrma:booth-008_gatan',
    name: 'BOOTH · 惊讶反应',
    fileRef: 'booth/008_gatan.vrma',
    checksum: 'ad2a5118837bfa6789cb89383d4e0bd98bed7685158b692bbfb6662ee42ae6c9',
    byteLength: 307340,
    durationMs: 11400,
    sourceKind: 'vrma',
    usage: 'reaction',
    distribution: 'builtin',
    sourceUrl: BOOTH_BUILTIN_SOURCE_URL,
    author: BOOTH_BUILTIN_AUTHOR,
    license: BOOTH_BUILTIN_LICENSE,
    rigCompatibility: { vrm0: 'dynamic-passed', vrm1: 'dynamic-passed', live2d: 'unknown' },
    loopQuality: 'not-applicable',
    access: ['preview', 'story'],
    reviewStatus: 'approved',
  },
] as const;

/** U3-4 BOOTH 8 + U3-4b 精选 21 条；均随安装包内置，仅 preview/story，不进入默认待机池。 */
export const BUILTIN_BOOTH_RECORDS = [
  ...BOOTH_ROUND1_RECORDS,
  ...BUILTIN_BOOTH_ROUND2_RECORDS,
] as const;

export const ORIGINAL_BUILTIN_PREFIX = 'original/';
export const ORIGINAL_BUILTIN_SOURCE_URL = 'https://github.com/flashJJ/workBuddyForMe';
export const ORIGINAL_BUILTIN_AUTHOR = 'WorkBuddyForMe';
export const ORIGINAL_BUILTIN_LICENSE = {
  id: 'CC0-1.0',
  commercial: 'yes',
  modification: 'yes',
  redistribution: 'yes',
  evidenceRef: 'apps/web/public/motions/original/README.md',
} as const;

function originalRecord(
  slug: string,
  name: string,
  file: string,
  checksum: string,
  byteLength: number,
  durationMs: number,
  usage: 'gesture' | 'reaction',
) {
  return {
    id: `builtin-original-${slug}`,
    canonicalId: `vrma:original-${slug}`,
    name,
    fileRef: `original/${file}`,
    checksum,
    byteLength,
    durationMs,
    sourceKind: 'vrma' as const,
    usage,
    distribution: 'builtin' as const,
    sourceUrl: ORIGINAL_BUILTIN_SOURCE_URL,
    author: ORIGINAL_BUILTIN_AUTHOR,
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

/** 2026-12-23 隔离 Electron 双 rig 动态评审 6/6 通过（见 original-pilots-dynamic-20261223.json）。 */
export const BUILTIN_ORIGINAL_RECORDS = [
  originalRecord('wave', '原创 · 挥手', 'wbfm-wave.vrma', '9601171396401f7812c071cd42c472b652f79637613602894434121800bd647d', 8892, 1600, 'gesture'),
  originalRecord('bow', '原创 · 鞠躬', 'wbfm-bow.vrma', '8ebed60f6fbb3488b2df9f42e62f35d469aa099a860350d8c2309485e68abf1a', 13632, 2000, 'reaction'),
  originalRecord('clap', '原创 · 鼓掌', 'wbfm-clap.vrma', '899973fb101fae6e8046c6b7eb8bbe071e07a1376eac62490445d3f40ac25cfe', 7300, 1800, 'reaction'),
] as const;

/** 全部随安装包内置的 VRMA：BOOTH CC0 29 条 + 自创原创 3 条。 */
export const BUILTIN_MOTION_RECORDS = [
  ...BUILTIN_BOOTH_RECORDS,
  ...BUILTIN_ORIGINAL_RECORDS,
] as const;

export function isBundledMotionFileRef(fileRef: string): boolean {
  return /^(?:booth|original)\/[A-Za-z0-9._-]+\.vrma$/.test(fileRef);
}

export function bundledMotionPublicUrl(fileRef: string): string {
  return `/motions/${fileRef}`;
}
