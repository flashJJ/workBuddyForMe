import { getObservationRuntimeStatus } from '@wbfm/core/observation';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';

export const dynamic = 'force-dynamic';

/** GET /api/pet/observation/status：仅返回模型/权限/运行态摘要，不返回 baseUrl、密钥或原始错误。 */
export const GET = defineRoute(({ services }) => jsonOk(getObservationRuntimeStatus(services.db)));
