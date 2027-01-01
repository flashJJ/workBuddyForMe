import { createInstalledEventScriptRepository, type DatabaseInstance } from '@wbfm/database';
import { eventScriptCapabilityPayloadSchema } from '@wbfm/shared/schemas';

/**
 * v7.70 ARC-04：启用中的能力包剧本（客户端短语触发匹配用；只读）。
 * 逐条解析 definitionJson，损坏/不合约载荷跳过（与路由原行为一致）。
 */
export function listEnabledEventScripts(db: DatabaseInstance) {
  const repo = createInstalledEventScriptRepository(db);
  return repo.listEnabled().flatMap((row) => {
    try {
      const payload = eventScriptCapabilityPayloadSchema.parse(JSON.parse(row.definitionJson));
      return [
        {
          id: row.id,
          name: row.name,
          packId: row.packId,
          definition: payload.definition,
          phrases: payload.trigger.phrases,
        },
      ];
    } catch {
      return [];
    }
  });
}
