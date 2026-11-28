import { runSelfReflection, shouldReflect } from '@wbfm/core';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseBody, readJsonBody } from '@/lib/server/validation';
import { selfReflectSchema } from '../_schemas';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * 手动触发一次反思（面板按钮）。
 * 被开关/节流/记忆不足挡住时返回 200 + reason，前端只提示不报错；
 * 模型失败返回 reason='failed'，同样不阻断面板其他操作。
 */
export const POST = defineRoute(async ({ request, services }) => {
  const deps = { db: services.db, cipher: services.cipher };
  const input = parseBody(selfReflectSchema, await readJsonBody(request));
  const check = shouldReflect(deps, { force: input.force });
  if (!check.ok) {
    return jsonOk({ reflection: null, applied: false, reason: check.reason });
  }
  const result = await runSelfReflection(deps, { force: input.force });
  if (!result) return jsonOk({ reflection: null, applied: false, reason: 'failed' });
  return jsonOk({ reflection: result.reflection, applied: result.applied, reason: 'ok' });
});
