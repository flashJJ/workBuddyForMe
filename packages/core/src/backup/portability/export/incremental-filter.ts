/**
 * v2.34：增量归档筛选（tasks / emotion / events 轨）。
 * 规则：只保留 since 之后新创建的行；既有行的修改与删除不进入增量。
 * 无法解析的负载按原样保留（解密/损坏由恢复端统一报错）。
 */
import type { BackupManifest } from '@wbfm/shared/backup';
import type { TaskTrackEntry } from '../../export/export-tasks-track';
import type { EventsTrackManifest } from '../../export/export-events-track';
import type { AgentHandoffTrackEntry, AgentRunTrackEntry } from '../export-agent-runs';

type EventsManifest = NonNullable<BackupManifest['tracks']['events']>;
type NumericEventsManifestKey = {
  [K in keyof EventsManifest]-?: EventsManifest[K] extends number | undefined ? K : never;
}[keyof EventsManifest];

export function isAfter(value: unknown, since: string): boolean {
  if (typeof value !== 'string' || value.length === 0) return true;
  // v032 默认 createdAt 是 SQLite UTC `YYYY-MM-DD HH:mm:ss`，不能直接与 ISO since 做字符串比较。
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)
    ? `${value.replace(' ', 'T')}Z`
    : value;
  const time = Date.parse(normalized);
  const sinceTime = Date.parse(since);
  if (Number.isNaN(time) || Number.isNaN(sinceTime)) return value > since;
  return time > sinceTime;
}

function parseArray<T>(raw: string | undefined): T[] | null {
  if (raw === undefined) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as T[]) : null;
  } catch {
    return null;
  }
}

interface EmotionRecord {
  updatedAt?: string;
  events?: Array<{ createdAt?: string }>;
}

/** tasks 轨：只保留 since 之后新建的运行/协作运行/交接 */
export function filterTasksFiles(
  files: Record<string, string>,
  counts: { entryCount: number; agentRunCount?: number; agentHandoffCount?: number },
  since: string,
): { entryCount: number; agentRunCount?: number; agentHandoffCount?: number } {
  const tasks = parseArray<TaskTrackEntry>(files['tasks.json']);
  if (tasks) {
    const kept = tasks.filter((entry) => isAfter(entry.run?.createdAt, since));
    files['tasks.json'] = JSON.stringify(kept, null, 2);
    counts.entryCount = kept.length;
  }
  const runs = parseArray<AgentRunTrackEntry>(files['agentRuns.json']);
  if (runs) {
    const kept = runs.filter((run) => isAfter(run.createdAt, since));
    files['agentRuns.json'] = JSON.stringify(kept, null, 2);
    counts.agentRunCount = kept.length;
  }
  const handoffs = parseArray<AgentHandoffTrackEntry>(files['agentHandoffs.json']);
  if (handoffs) {
    const kept = handoffs.filter((handoff) => isAfter(handoff.createdAt, since));
    files['agentHandoffs.json'] = JSON.stringify(kept, null, 2);
    counts.agentHandoffCount = kept.length;
  }
  return counts;
}

/** emotion 轨：只保留新状态与新事件；老状态作为事件壳保留 */
export function filterEmotionFile(
  files: Record<string, string>,
  since: string,
): number | null {
  const records = parseArray<EmotionRecord>(files['emotion.json']);
  if (!records) return null;
  const kept: EmotionRecord[] = [];
  for (const record of records) {
    const events = (record.events ?? []).filter((event) => isAfter(event.createdAt, since));
    const stateNew = isAfter(record.updatedAt, since);
    if (!stateNew && events.length === 0) continue;
    kept.push({ ...record, events });
  }
  files['emotion.json'] = JSON.stringify(kept, null, 2);
  return kept.length;
}

function filterList<T>(raw: string | undefined, since: string): T[] | null {
  const rows = parseArray<T>(raw);
  return rows ? rows.filter((row) => isAfter((row as { createdAt?: string }).createdAt, since)) : null;
}

/** events 轨：所有追加型文件按 createdAt 过滤，并重算 manifest 计数 */
export function filterEventsFiles(
  files: Record<string, string>,
  manifest: EventsManifest,
  since: string,
): void {
  const events = files['events.json'];
  if (events) {
    try {
      const parsed = JSON.parse(events) as {
        assistants?: Array<{ createdAt?: string }>;
        schedules?: Array<{ createdAt?: string }>;
        usage?: Array<{ createdAt?: string }>;
        triggers?: Array<{ createdAt?: string }>;
      };
      const assistants = (parsed.assistants ?? []).filter((row) => isAfter(row.createdAt, since));
      const schedules = (parsed.schedules ?? []).filter((row) => isAfter(row.createdAt, since));
      const usage = (parsed.usage ?? []).filter((row) => isAfter(row.createdAt, since));
      const triggers = (parsed.triggers ?? []).filter((row) => isAfter(row.createdAt, since));
      files['events.json'] = JSON.stringify({ assistants, schedules, usage, triggers }, null, 2);
      manifest.assistantCount = assistants.length;
      manifest.scheduleCount = schedules.length;
      manifest.usageCount = usage.length;
      manifest.triggerCount = triggers.length;
    } catch {
      /* 保留原负载 */
    }
  }

  const mappings: Array<[string, NumericEventsManifestKey]> = [
    ['characterCards.json', 'cardCount'],
    ['stageScenes.json', 'stageSceneCount'],
    ['meetings.json', 'meetingCount'],
    ['meetingMessages.json', 'meetingMessageCount'],
    ['relationshipMilestones.json', 'relationshipMilestoneCount'],
    ['modInstalls.json', 'modInstallCount'],
    ['vrmAvatars.json', 'vrmAvatarCount'],
    ['motionAssets.json', 'motionAssetCount'],
    ['memories.json', 'memoryCount'],
    ['meetingConclusions.json', 'meetingConclusionCount'],
    ['meetingActionItems.json', 'meetingActionItemCount'],
  ];
  for (const [name, key] of mappings) {
    const kept = filterList<{ createdAt?: string }>(files[name], since);
    if (!kept) continue;
    files[name] = JSON.stringify(kept, null, 2);
    manifest[key] = kept.length;
  }

  // v6.20：会议记忆五类文件是授权/状态集合，必须保留完整快照；
  // manifest.meetingMemorySnapshot=true，恢复端按版本对账，不能按 createdAt 截断。
  const meetingMemoryMappings = [
    ['meetingMemorySettings.json', 'meetingMemorySettingCount'],
    ['meetingMemoryBatches.json', 'meetingMemoryBatchCount'],
    ['meetingMemoryCandidates.json', 'meetingMemoryCandidateCount'],
    ['meetingMemorySources.json', 'meetingMemorySourceCount'],
    ['meetingMemoryGrants.json', 'meetingMemoryGrantCount'],
  ];
  for (const [name, key] of meetingMemoryMappings as Array<[string, NumericEventsManifestKey]>) {
    const rows = parseArray<unknown>(files[name]);
    if (!rows) continue;
    files[name] = JSON.stringify(rows, null, 2);
    manifest[key] = rows.length;
  }

  // v7.3：授权是当前状态而非追加记录；与会议记忆一样保留完整快照并重算计数。
  const knowledgeGrants = parseArray<unknown>(files['meetingKnowledgeGrants.json']);
  if (knowledgeGrants) {
    files['meetingKnowledgeGrants.json'] = JSON.stringify(knowledgeGrants, null, 2);
    manifest.meetingKnowledgeGrantCount = knowledgeGrants.length;
  }

  const storyMappings = [
    ['storyEvents.json', 'storyEventCount'],
    ['storyThreads.json', 'storyThreadCount'],
    ['storyReviews.json', 'storyReviewCount'],
    ['storyReviewSources.json', 'storyReviewSourceCount'],
  ] as Array<[string, NumericEventsManifestKey]>;
  for (const [name, key] of storyMappings) {
    const kept = filterList<{ createdAt?: string }>(files[name], since);
    if (!kept) continue;
    files[name] = JSON.stringify(kept, null, 2);
    manifest[key] = kept.length;
  }
  const storyMigrations = parseArray<unknown>(files['storyMigrations.json']);
  if (storyMigrations) manifest.storyMigrationCount = storyMigrations.length;

  filterWorkspaceFile(files, manifest, since);
  filterSelfFile(files, manifest, since);
}

interface SelfBackupRows {
  selves?: Array<{ updatedAt?: string }>;
  memories?: Array<{ createdAt?: string }>;
  desires?: Array<{ createdAt?: string }>;
  reflections?: Array<{ createdAt?: string }>;
  strategies?: Array<{ createdAt?: string }>;
  dates?: Array<{ createdAt?: string }>;
}

/** v5.11：自我轨按档案 updatedAt / 其余 createdAt 过滤，并重算计数 */
function filterSelfFile(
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
function filterWorkspaceFile(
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

export type { EventsTrackManifest };
