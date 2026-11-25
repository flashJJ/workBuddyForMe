import { runMemoryWorkspaceDream } from '@wbfm/core/workspace';
import { memoryDreamRunSchema } from '@wbfm/shared/schemas';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseBody, readJsonBody } from '@/lib/server/validation';

export const dynamic = 'force-dynamic';

/** v5.3：手动触发工作区整理（dreaming）；默认受每日 token 预算限制。 */
export const POST = defineRoute(async ({ request, services }) => {
  const raw = await readJsonBody(request).catch(() => ({}));
  const input = parseBody(memoryDreamRunSchema, raw ?? {});
  return jsonOk(
    await runMemoryWorkspaceDream(
      { db: services.db, cipher: services.cipher },
      { force: input.force },
    ),
  );
});
