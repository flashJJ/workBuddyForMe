import { z } from 'zod';
import { isEnvFlagOn } from '@wbfm/config';
import { createSettingsRepository } from '@wbfm/database';
import { ApiError } from '@wbfm/shared/errors';
import { sceneSchema } from '@wbfm/shared/schemas';
import { jsonOk } from '@/lib/server/api-response';
import { parseBody, readJsonBody } from '@/lib/server/validation';
import { defineRoute } from '@/lib/server/with-api-handler';
import { SHOW_TEMPLATE_SAMPLES } from '@/features/avatar';
import {
  PET_SCRIPT_JOURNAL_KEY,
  recordGenerated,
  resolveJournal,
} from '@/features/avatar/script/generation';

export const dynamic = 'force-dynamic';

const seedSchema = z.object({
  sceneId: z.string().trim().min(1).max(120),
  title: z.string().trim().min(1).max(40).optional(),
  theme: z.string().trim().max(80).optional(),
  source: z.enum(['auto', 'manual']).optional(),
  at: z.number().int().positive().optional(),
  /** v6.14 M2：可选完整剧本（五人构图等 E2E 场景），缺省克隆内置样例 */
  scene: sceneSchema.optional(),
});

/**
 * E2E 专用：写入一条剧场日记（仅 WBFM_MOCK_AI=1 挂载，生产环境恒 404）。
 *
 * 生成器依赖真实模型，E2E 无模型时无法产出日记；这里用内置样例克隆一份剧本，
 * 走与生成器相同的 recordGenerated 写入，保证列表/重演/删除链路仍是真实 API。
 */
export const POST = defineRoute(async ({ request, services }) => {
  if (!isEnvFlagOn('mockAi')) throw ApiError.notFound('测试写入接口');
  const input = parseBody(seedSchema, await readJsonBody(request));
  const base = input.scene ?? SHOW_TEMPLATE_SAMPLES.find((scene) => scene.id === 'show.dialogue.sample');
  if (!base) throw ApiError.notFound('样例剧本');
  const settings = createSettingsRepository(services.db);
  const state = resolveJournal(settings.getJson<unknown>(PET_SCRIPT_JOURNAL_KEY, null));
  const next = recordGenerated(state, {
    sceneId: input.sceneId,
    title: input.title ?? 'E2E 午后短剧',
    theme: input.theme ?? '雨后的便利店',
    trigger: 'touch::body::tap',
    source: input.source ?? 'manual',
    at: input.at ?? Date.now(),
    scene: { ...base, id: input.sceneId },
  });
  settings.setJson(PET_SCRIPT_JOURNAL_KEY, next);
  return jsonOk({ ok: true, sceneId: input.sceneId });
});
