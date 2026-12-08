import { createStoryEventRepo, type DatabaseInstance } from '@wbfm/database';

export interface PerformanceStoryInput {
  sceneId: string;
  title: string;
  theme?: string;
  tags?: string[];
  cliffhanger?: string | null;
  resolves?: string | null;
  occurredAt: string;
}

/** 只保存场景引用与剧情元数据，不保存完整 Scene/剧本台词/模型请求。 */
export function recordPerformanceStory(db: DatabaseInstance, input: PerformanceStoryInput) {
  const key = `performance:${input.sceneId}`;
  return createStoryEventRepo(db).insert({
    id: key,
    sourceType: 'performance',
    sourceKey: key,
    sourceEventId: input.sceneId,
    sceneId: input.sceneId,
    eventType: 'scene',
    title: input.title || input.sceneId,
    theme: input.theme ?? '',
    tags: input.tags ?? [],
    cliffhanger: input.cliffhanger ?? null,
    resolves: input.resolves ?? null,
    occurredAt: input.occurredAt,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
}
