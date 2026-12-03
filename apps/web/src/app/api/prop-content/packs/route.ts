import { createPropContentService } from '@wbfm/core/services';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** v6.15 M1：GET /api/prop-content/packs — 舞台内容包管理列表（含停用包、来源、许可与问题） */
export const GET = defineRoute(({ services }) =>
  jsonOk(createPropContentService({ db: services.db }).listPacks()),
);
