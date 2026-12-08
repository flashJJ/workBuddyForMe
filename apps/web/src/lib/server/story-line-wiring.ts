import type { DatabaseInstance } from '@wbfm/database';
import { migrateLegacyStoryKv, createMeetingStoryProjection } from '@wbfm/core/story-line';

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
