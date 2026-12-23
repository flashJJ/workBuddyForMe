import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import {
  projectUnifiedMotionCatalog,
  resolveCatalogRig,
  type UnifiedRig,
} from '@/features/avatar/motion/catalog';
import { BUILTIN_MOTION_RECORDS } from '@/features/avatar/motion';
import { createPetChannelClient } from '@wbfm/core/pet';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/motions/catalog[?rig=vrm0|vrm1|live2d]
 * 只读元数据投影；不读取/解码动作文件，不改变能力清单、待机池或播放状态。
 * 默认只投影已导入 motion_assets，不自动混入内置 MOTIONS；rig 未知/缺省即无法判定播放。
 */
export const GET = defineRoute(async ({ request, services }) => {
  const url = new URL(request.url);
  const requestedRig = url.searchParams.get('rig');
  let rigResolution: { rig?: UnifiedRig; rigSource: string };
  if (requestedRig === 'current-pet') {
    try {
      const status = await createPetChannelClient({ timeoutMs: 1_500 }).status();
      rigResolution = status.rig
        ? { rig: status.rig, rigSource: 'current-pet' }
        : { rigSource: 'current-pet-unknown' };
    } catch {
      rigResolution = { rigSource: 'current-pet-unavailable' };
    }
  } else {
    rigResolution = resolveCatalogRig({
      explicitRig: requestedRig,
      modelId: url.searchParams.get('modelId'),
      avatars: services.vrmAvatars.list(),
    });
  }
  const catalog = projectUnifiedMotionCatalog({
    motions: [],
    // v7.71 U3-4/U3-4b + v7.27：BOOTH CC0 与自创 original 内置资产与用户导入行一起进入统一目录（DB 行在前）
    motionAssets: [...services.motions.list(), ...BUILTIN_MOTION_RECORDS],
    ...(rigResolution.rig ? { rig: rigResolution.rig } : {}),
  });
  return jsonOk({ catalog, rigSource: rigResolution.rigSource });
});
