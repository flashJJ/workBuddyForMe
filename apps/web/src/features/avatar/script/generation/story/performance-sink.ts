import type { DatabaseInstance } from '@wbfm/database';
import { recordPerformanceStory } from '@wbfm/core/story-line';

/** 场景 KV/日记已保存后的 best-effort 投影；失败不回滚用户剧本，可由重复提交/回填重试。 */
export function commitPerformanceStory(
  db: DatabaseInstance,
  input: {
    scene: { id: string };
    meta: { title: string; theme: string; tags: string[]; cliffhanger?: string | null; resolves?: string | null };
    atMs: number;
  },
): void {
  try {
    recordPerformanceStory(db, {
      sceneId: input.scene.id,
      title: input.meta.title,
      theme: input.meta.theme,
      tags: input.meta.tags,
      cliffhanger: input.meta.cliffhanger,
      resolves: input.meta.resolves,
      occurredAt: new Date(input.atMs).toISOString(),
    });
  } catch (error) {
    console.warn(
      `[story-line] 演出事件入账失败 scene=${input.scene.id}，可重试`,
      error instanceof Error ? error.message : 'unknown',
    );
  }
}
