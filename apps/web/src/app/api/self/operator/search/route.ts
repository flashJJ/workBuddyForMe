import { z } from 'zod';
import { createSettingsService, searchOperatorSnippets } from '@wbfm/core';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseBody, readJsonBody } from '@/lib/server/validation';

export const dynamic = 'force-dynamic';

const searchBodySchema = z
  .object({
    query: z.string().trim().min(1).max(200),
  })
  .strict();

/**
 * v5.18：只读预览她会从旧对话里翻到什么。
 * 与提示词注入共用同一套检索，不写入对话、不改变任何状态。
 * v5.21：开关关闭时返回 disabled，前端据此区分「没翻到」与「没开检索」。
 */
export const POST = defineRoute(async ({ request, services }) => {
  const input = parseBody(searchBodySchema, await readJsonBody(request));
  const settings = createSettingsService({ db: services.db, cipher: services.cipher }).get();
  if (settings.selfMemoryEnabled === false) {
    return jsonOk({ snippets: [], disabled: true });
  }
  const snippets = searchOperatorSnippets(services, { query: input.query, settings });
  return jsonOk({ snippets, disabled: false });
});
