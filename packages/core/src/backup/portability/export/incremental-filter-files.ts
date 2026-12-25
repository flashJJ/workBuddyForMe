/**
 * v7.35 M2：events 轨的自/工作区文件过滤与总条数统计（从 incremental-filter.ts 纯搬运拆出；行为不变）。
 */
import type { BackupManifest } from '@wbfm/shared/backup';
import { isAfter } from './incremental-filter-shared';

type EventsManifest = NonNullable<BackupManifest['tracks']['events']>;

interface SelfBackupRows {
  selves?: Array<{ updatedAt?: string }>;
  memories?: Array<{ createdAt?: string }>;
  desires?: Array<{ createdAt?: string }>;
  reflections?: Array<{ createdAt?: string }>;
  strategies?: Array<{ createdAt?: string }>;
  dates?: Array<{ createdAt?: string }>;
}

/** v5.11：自我轨按档案 updatedAt / 其余 createdAt 过滤，并重算计数 */
export function filterSelfFile(
  files: Record<string, string>,
  manifest: EventsManifest,
  since: string,
): void {
  const raw = files['self.json'];
  if (!raw) return;
  try {
    const parsed = JSON.parse(raw) as SelfBackupRows;
    const selves = (parsed.selves ?? []).filter((row) => isAfter(row.updatedAt, since));
    const memories = (parsed.memories ?? []).filter((row) => isAfter(row.createdAt, since));
    const desires = (parsed.desires ?? []).filter((row) => isAfter(row.createdAt, since));
    const reflections = (parsed.reflections ?? []).filter((row) => isAfter(row.createdAt, since));
    const strategies = (parsed.strategies ?? []).filter((row) => isAfter(row.createdAt, since));
    const dates = (parsed.dates ?? []).filter((row) => isAfter(row.createdAt, since));
    files['self.json'] = JSON.stringify(
      { selves, memories, desires, reflections, strategies, dates },
      null,
      2,
    );
    manifest.selfProfileCount = selves.length;
    manifest.selfMemoryCount = memories.length;
    manifest.selfDesireCount = desires.length;
    manifest.selfReflectionCount = reflections.length;
    manifest.selfStrategyCount = strategies.length;
    manifest.selfDateCount = dates.length;
  } catch {
    /* 保留原负载 */
  }
}

interface WorkspaceBackupRows {
  nodes?: Array<{ updatedAt?: string; content?: string }>;
  revisions?: Array<{ createdAt?: string }>;
  links?: Array<{ createdAt?: string }>;
  reviews?: Array<{ createdAt?: string }>;
  events?: Array<{ createdAt?: string }>;
}

/** 工作区按节点 updatedAt / 其余行 createdAt 过滤，并重算文件数与体积 */
export function filterWorkspaceFile(
  files: Record<string, string>,
  manifest: EventsManifest,
  since: string,
): void {
  const raw = files['memoryWorkspace.json'];
  if (!raw) return;
  try {
    const parsed = JSON.parse(raw) as WorkspaceBackupRows;
    const nodes = (parsed.nodes ?? []).filter((row) => isAfter(row.updatedAt, since));
    const revisions = (parsed.revisions ?? []).filter((row) => isAfter(row.createdAt, since));
    const links = (parsed.links ?? []).filter((row) => isAfter(row.createdAt, since));
    const reviews = (parsed.reviews ?? []).filter((row) => isAfter(row.createdAt, since));
    const events = (parsed.events ?? []).filter((row) => isAfter(row.createdAt, since));
    files['memoryWorkspace.json'] = JSON.stringify(
      { nodes, revisions, links, reviews, events },
      null,
      2,
    );
    manifest.workspaceFileCount = nodes.length;
    manifest.workspaceRevisionCount = revisions.length;
    manifest.workspaceBytes = nodes.reduce((sum, node) => sum + (node.content?.length ?? 0), 0);
  } catch {
    /* 保留原负载 */
  }
}

/** 过滤后重算 events 轨总条数（用于报告与进度） */
export function eventsTotal(manifest: EventsManifest): number {
  return (
    manifest.assistantCount +
    manifest.scheduleCount +
    manifest.usageCount +
    (manifest.triggerCount ?? 0) +
    (manifest.cardCount ?? 0) +
    (manifest.stageSceneCount ?? 0) +
    (manifest.meetingCount ?? 0) +
    (manifest.meetingMessageCount ?? 0) +
    (manifest.relationshipMilestoneCount ?? 0) +
    (manifest.modInstallCount ?? 0) +
    (manifest.vrmAvatarCount ?? 0) +
    (manifest.motionAssetCount ?? 0) +
    (manifest.memoryCount ?? 0) +
    (manifest.meetingConclusionCount ?? 0) +
    (manifest.meetingActionItemCount ?? 0) +
    (manifest.meetingMemorySettingCount ?? 0) +
    (manifest.meetingMemoryBatchCount ?? 0) +
    (manifest.meetingMemoryCandidateCount ?? 0) +
    (manifest.meetingMemorySourceCount ?? 0) +
    (manifest.meetingMemoryGrantCount ?? 0) +
    (manifest.meetingKnowledgeGrantCount ?? 0) +
    (manifest.storyEventCount ?? 0) +
    (manifest.storyThreadCount ?? 0) +
    (manifest.storyMigrationCount ?? 0) +
    (manifest.storyReviewCount ?? 0) +
    (manifest.storyReviewSourceCount ?? 0) +
    (manifest.workspaceFileCount ?? 0) +
    (manifest.selfProfileCount ?? 0) +
    (manifest.selfMemoryCount ?? 0) +
    (manifest.selfDesireCount ?? 0) +
    (manifest.selfReflectionCount ?? 0) +
    (manifest.selfStrategyCount ?? 0) +
    (manifest.selfDateCount ?? 0)
  );
}
