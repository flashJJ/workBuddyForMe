import { z } from 'zod';
import { CAPABILITY_PACK_IDS } from '@wbfm/shared/capabilities';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseBody, readJsonBody } from '@/lib/server/validation';
import { getCapabilityCenter } from '@/lib/server/capability-center';

export const dynamic = 'force-dynamic';

const applyPackSchema = z
  .object({
    packId: z.enum(CAPABILITY_PACK_IDS),
    /** 显式覆盖用户手工改动（默认尊重用户覆盖） */
    force: z.boolean().optional(),
  })
  .strict();

/** 应用傻瓜包（幂等、版本记录、不覆盖用户覆盖）；首启/设置 6 卡/体检共用 */
export const POST = defineRoute(async ({ request, services }) => {
  const input = parseBody(applyPackSchema, await readJsonBody(request));
  const service = getCapabilityCenter(services);
  const result = service.applyPack(input);
  const readiness = await service.getReadiness();
  return jsonOk({ result, readiness });
});
