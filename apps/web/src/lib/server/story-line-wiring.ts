import type { DatabaseInstance } from '@wbfm/database';
import {
  migrateLegacyStoryKv,
  createMeetingStoryProjection,
  createStoryLineQuery,
  createStoryThreadService,
  createStoryGovernanceService,
} from '@wbfm/core/story-line';
import type { MemoryService } from '@wbfm/core/memory';
import type { AuditService } from '@wbfm/core/governance';

function performanceAvailable(db: DatabaseInstance, sceneId: string): boolean {
  if (db.prepare(`SELECT 1 FROM stage_scenes WHERE id=?`).get(sceneId)) return true;
  for (const key of ['pet-script.generation', 'pet-script.journal']) {
    const row = db.prepare(`SELECT value FROM settings_kv WHERE key=?`).get(key) as { value: string } | undefined;
    if (!row) continue;
    try {
      const value = JSON.parse(row.value) as {
        scenes?: Array<{ id?: string }>;
        items?: Array<{ sceneId?: string; scene?: { id?: string } }>;
      };
      if (value.scenes?.some((scene) => scene.id === sceneId)) return true;
      if (value.items?.some((item) => item.sceneId === sceneId && item.scene)) return true;
    } catch {
      // 损坏 KV 由原生成设置解析器安全降级；故事线只标记来源不可用。
    }
  }
  return false;
}

export function createStoryLineServices(db: DatabaseInstance, memories: MemoryService, audit: AuditService) {
  return {
    query: createStoryLineQuery(db, (sceneId) => performanceAvailable(db, sceneId)),
    threads: createStoryThreadService(db, audit),
    governance: createStoryGovernanceService(db, memories, audit),
  };
}

/** 启动时重试旧剧情迁移；失败不阻断会议/聊天等其他服务。 */
export function reconcileStoryLineOnStartup(db: DatabaseInstance): void {
  try {
    const result = migrateLegacyStoryKv({ db });
    if (result.events > 0 || result.threads > 0 || result.skipped > 0) {
      console.info(`[story-line] 旧剧情迁移：事件 ${result.events}，线索 ${result.threads}，跳过 ${result.skipped}`);
    }
  } catch (error) {
    console.warn(
      '[story-line] 旧剧情迁移暂未完成，将在下次启动重试',
      error instanceof Error ? error.message : 'unknown',
    );
  }
  try {
    const result = createMeetingStoryProjection(db).backfill();
    if (result.events > 0) console.info(`[story-line] 会议来源回填：${result.events}/${result.scanned}`);
  } catch (error) {
    console.warn(
      '[story-line] 会议来源回填暂未完成，将在下次启动重试',
      error instanceof Error ? error.message : 'unknown',
    );
  }
}
