import { buildOperatorSnapshot } from '@wbfm/core';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';

export const dynamic = 'force-dynamic';

/** v5.12 面板「她了解到的近况」：跨助手最近会话（只读，不含对话正文） */
export const GET = defineRoute(({ services }) => {
  const deps = { db: services.db, cipher: services.cipher };
  const snapshot = buildOperatorSnapshot(deps);
  return jsonOk({ items: snapshot.items });
});
