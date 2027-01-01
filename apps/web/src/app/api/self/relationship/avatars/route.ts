import { listSelfRelationshipAvatars } from '@wbfm/core/emotion';
import { resolveSelfKey } from '@wbfm/core';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';

export type { SelfRelationshipAvatarView } from '@wbfm/core/emotion';

export const dynamic = 'force-dynamic';

/**
 * v5.16：列出各形象的关系概览（只读）。
 * 情绪/关系按 selfKey 归属；这里一次返回全部形象，便于恢复后确认数据落在哪个形象。
 * v7.70 ARC-04：聚合逻辑下沉 core emotion（relationship-views-service）。
 */
export const GET = defineRoute(({ services }) => {
  const currentSelfKey = resolveSelfKey(services);
  const avatarNames = new Map(
    services.vrmAvatars.list().map((avatar) => [avatar.fileRef, avatar.name]),
  );
  return jsonOk({
    currentSelfKey,
    avatars: listSelfRelationshipAvatars(services.db, { currentSelfKey, avatarNames }),
  });
});
