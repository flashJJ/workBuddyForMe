import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { projectUnifiedMotionCatalog } from '@/features/avatar/motion/catalog';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/motions/catalog[?rig=vrm0|vrm1|live2d]
 * 只读元数据投影；不读取/解码动作文件，不改变能力清单、待机池或播放状态。
 * 默认只投影已导入 motion_assets，不自动混入内置 MOTIONS；rig 未知/缺省即无法判定播放。
 */
export const GET = defineRoute(({ request, services }) => {
  const rawRig = new URL(request.url).searchParams.get('rig');
  const rig = rawRig === 'vrm0' || rawRig === 'vrm1' || rawRig === 'live2d'
    ? rawRig
    : undefined;
  const catalog = projectUnifiedMotionCatalog({
    motions: [],
    motionAssets: services.motions.list(),
    ...(rig ? { rig } : {}),
  });
  return jsonOk({ catalog });
});
