import { z } from 'zod';
import type { Scene } from '@wbfm/shared/schemas';
import { jsonOk } from '@/lib/server/api-response';
import { defineRoute } from '@/lib/server/with-api-handler';
import { createPetScriptServer } from '@/features/avatar/script/generation';
import { SHOW_TEMPLATE_SAMPLES } from '@/features/avatar';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const idSchema = z.string().trim().min(1).max(120);

/**
 * GET /api/pet/script/scene?id=... — v6.0 M5 舞台取剧本。
 * 顺序：生成队列 → 剧场日记（完整剧本快照）→ M4 模板样例兜底。
 */
export const GET = defineRoute(({ request, services }) => {
  const parsed = idSchema.safeParse(new URL(request.url).searchParams.get('id'));
  if (!parsed.success) return jsonOk({ scene: null });
  const id = parsed.data;
  const server = createPetScriptServer(services);
  const scene: Scene | null =
    server.generator.list().scenes.find((item) => item.id === id) ??
    server.journal.scene(id) ??
    SHOW_TEMPLATE_SAMPLES.find((item) => item.id === id) ??
    null;
  return jsonOk({ scene });
});
