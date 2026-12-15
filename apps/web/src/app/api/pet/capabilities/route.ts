import { ApiError } from '@wbfm/shared/errors';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { getPetCapabilityManifest, buildRigScopedPetManifest } from '@/features/pet/capabilities';
import type { UnifiedRig } from '@/features/avatar/motion/catalog';

export const dynamic = 'force-dynamic';

const RIG_VALUES: readonly UnifiedRig[] = ['vrm0', 'vrm1', 'live2d'];

/**
 * GET /api/pet/capabilities[?rig=vrm0|vrm1|live2d]
 * 不带 rig 保持静态内置清单（core/MCP 行为不变）；带有效 rig 时追加
 * 当前目录中通过 story 门的 VRMA。rig=unknown 显式返回未判定版本的动态清单。
 */
export const GET = defineRoute(async ({ request, services }) => {
  const rawRig = new URL(request.url).searchParams.get('rig');
  if (rawRig !== null && rawRig !== 'unknown' && !RIG_VALUES.includes(rawRig as UnifiedRig)) {
    throw new ApiError('VALIDATION_ERROR', 'rig 必须是 vrm0、vrm1、live2d 或 unknown');
  }
  if (rawRig === null) return jsonOk(getPetCapabilityManifest());
  const rig = rawRig === 'unknown' ? null : rawRig as UnifiedRig;
  return jsonOk(buildRigScopedPetManifest(services.motions, rig));
});
