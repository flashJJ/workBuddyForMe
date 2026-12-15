import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import {
  projectUnifiedMotionCatalog,
  resolveCatalogRig,
} from '@/features/avatar/motion/catalog';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/motions/catalog[?rig=vrm0|vrm1|live2d]
 * 只读元数据投影；不读取/解码动作文件，不改变能力清单、待机池或播放状态。
 * 默认只投影已导入 motion_assets，不自动混入内置 MOTIONS；rig 未知/缺省即无法判定播放。
 */
export const GET = defineRoute(({ request, services }) => {
  const url = new URL(request.url);
  const rigResolution = resolveCatalogRig({
    explicitRig: url.searchParams.get('rig'),
    modelId: url.searchParams.get('modelId'),
    avatars: services.vrmAvatars.list(),
  });
  const catalog = projectUnifiedMotionCatalog({
    motions: [],
    motionAssets: services.motions.list(),
    ...(rigResolution.rig ? { rig: rigResolution.rig } : {}),
  });
  return jsonOk({ catalog, rigSource: rigResolution.rigSource });
});
