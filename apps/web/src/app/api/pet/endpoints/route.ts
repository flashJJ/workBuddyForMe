import { z } from 'zod';
import {
  applyPetEndpointPatch,
  readPetEndpoints,
  writePetEndpoints,
} from '@wbfm/core/pet';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseBody, readJsonBody } from '@/lib/server/validation';
import { resolvePetOrigin } from '@/lib/server/pet';
import type { PetEndpointsState } from '@wbfm/shared/pet';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const patchSchema = z
  .object({
    target: z.enum(['mcp', 'obs']),
    enabled: z.boolean().optional(),
    rotate: z.boolean().optional(),
    modelId: z.string().min(1).max(64).optional(),
  })
  .strict()
  .refine(
    (v) => v.enabled !== undefined || v.rotate === true || v.modelId !== undefined,
    { message: '至少提供 enabled/rotate/modelId 之一' },
  );

function view(state: PetEndpointsState, origin: string) {
  return {
    mcp: state.mcp,
    obs: state.obs,
    urls: {
      mcp: `${origin}/api/pet/mcp`,
      obs: `${origin}/pet/obs?token=${state.obs.token}`,
    },
  };
}

/** GET /api/pet/endpoints — 设置页读取 MCP/OBS 开关、token 与地址 */
export const GET = defineRoute(({ request }) =>
  jsonOk(view(readPetEndpoints(), resolvePetOrigin(request))),
);

/** PATCH /api/pet/endpoints — 开关 / 轮换 / OBS 模型；关闭保留 token */
export const PATCH = defineRoute(async ({ request }) => {
  const patch = parseBody(patchSchema, await readJsonBody(request));
  const next = applyPetEndpointPatch(readPetEndpoints(), patch);
  writePetEndpoints(next);
  return jsonOk(view(next, resolvePetOrigin(request)));
});
