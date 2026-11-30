import { evaluateShowQuality } from '@wbfm/shared/schemas';
import { jsonOk } from '@/lib/server/api-response';
import { defineRoute } from '@/lib/server/with-api-handler';
import { createPetScriptServer } from '@/features/avatar/script/generation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET /api/pet/script/quality/show — v6.0 M5 生成队列质量评测（只读） */
export const GET = defineRoute(({ services }) => {
  const view = createPetScriptServer(services).generator.list();
  const report = evaluateShowQuality(
    view.scenes.map((scene) => ({ scene, theme: view.sceneMeta[scene.id]?.theme })),
  );
  return jsonOk(report);
});
