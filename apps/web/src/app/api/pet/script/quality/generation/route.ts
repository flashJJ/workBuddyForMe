import { jsonOk } from '@/lib/server/api-response';
import { defineRoute } from '@/lib/server/with-api-handler';
import {
  buildGenerationQualityReport,
  createPetScriptServer,
} from '@/features/avatar/script/generation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** v6.15 M3：GET /api/pet/script/quality/generation — 生成失败原因/原语覆盖/降级 Top N（只读） */
export const GET = defineRoute(({ services }) => {
  const scenes = createPetScriptServer(services).generator.list().scenes;
  return jsonOk(buildGenerationQualityReport(services.db, scenes));
});
