/**
 * v1.7 恢复轨选择与占位探测（从 restore.ts 抽出守 300 行门禁）。
 * 未显式指定 tracks 时：恢复归档中实际存在且有条目的轨道。
 */
import type { BackupManifest, BackupTrack } from '@wbfm/shared/backup';

export function determineTracks(manifest: BackupManifest, files: ReadonlyMap<string, unknown>): BackupTrack[] {
  const tracks: BackupTrack[] = [];
  if (files.has('conversations.json') && manifest.tracks.conversations.entryCount > 0) tracks.push('conversations');
  if (files.has('knowledge.json') && manifest.tracks.knowledge.knowledgeBaseCount > 0) tracks.push('knowledge');
  if (files.has('settings.json')) tracks.push('settings');
  if (files.has('attachments.json') && manifest.tracks.attachments.entryCount > 0) tracks.push('attachments');
  if (files.has('skills.json') && (manifest.tracks.skills?.entryCount ?? 0) > 0) tracks.push('skills');
  if (files.has('tasks.json') && (manifest.tracks.tasks?.entryCount ?? 0) > 0) tracks.push('tasks');
  if (files.has('emotion.json') && (manifest.tracks.emotion?.entryCount ?? 0) > 0) tracks.push('emotion');
  const meetingMemoryFiles = [
    'meetingMemorySettings.json',
    'meetingMemoryBatches.json',
    'meetingMemoryCandidates.json',
    'meetingMemorySources.json',
    'meetingMemoryGrants.json',
    'meetingKnowledgeGrants.json',
    'storyEvents.json',
    'storyThreads.json',
    'storyMigrations.json',
    'storyReviews.json',
    'storyReviewSources.json',
  ];
  const hasEventsPayload =
    files.has('events.json') || files.has('motionAssets.json') ||
    meetingMemoryFiles.some((name) => files.has(name));
  if (
    hasEventsPayload &&
    ((manifest.tracks.events?.scheduleCount ?? 0) > 0 ||
      (manifest.tracks.events?.usageCount ?? 0) > 0 ||
      (manifest.tracks.events?.assistantCount ?? 0) > 0 ||
      (manifest.tracks.events?.triggerCount ?? 0) > 0 ||
      // v1.8：只有角色卡（无助手/提醒/流水）的归档也要恢复 events 轨
      (manifest.tracks.events?.cardCount ?? 0) > 0 ||
      // v1.9–v2.0：舞台/会议/里程碑/mod 登记/VRM 引用任一非空同样入选
      (manifest.tracks.events?.stageSceneCount ?? 0) > 0 ||
      (manifest.tracks.events?.meetingCount ?? 0) > 0 ||
      (manifest.tracks.events?.meetingMessageCount ?? 0) > 0 ||
      (manifest.tracks.events?.relationshipMilestoneCount ?? 0) > 0 ||
      (manifest.tracks.events?.modInstallCount ?? 0) > 0 ||
      (manifest.tracks.events?.vrmAvatarCount ?? 0) > 0 ||
      (manifest.tracks.events?.motionAssetCount ?? 0) > 0 ||
      (manifest.tracks.events?.memoryCount ?? 0) > 0 ||
      // v5.3：只有工作区页面的归档也要恢复 events 轨
      (manifest.tracks.events?.workspaceFileCount ?? 0) > 0 ||
      (manifest.tracks.events?.meetingConclusionCount ?? 0) > 0 ||
      (manifest.tracks.events?.meetingActionItemCount ?? 0) > 0 ||
      // v6.20：只有会议记忆设置/候选/来源/授权的归档也入选 events
      (manifest.tracks.events?.meetingMemorySettingCount ?? 0) > 0 ||
      (manifest.tracks.events?.meetingMemoryBatchCount ?? 0) > 0 ||
      (manifest.tracks.events?.meetingMemoryCandidateCount ?? 0) > 0 ||
      (manifest.tracks.events?.meetingMemorySourceCount ?? 0) > 0 ||
      (manifest.tracks.events?.meetingMemoryGrantCount ?? 0) > 0 ||
      (manifest.tracks.events?.meetingKnowledgeGrantCount ?? 0) > 0 ||
      (manifest.tracks.events?.storyEventCount ?? 0) > 0 ||
      (manifest.tracks.events?.storyThreadCount ?? 0) > 0 ||
      (manifest.tracks.events?.storyMigrationCount ?? 0) > 0 ||
      (manifest.tracks.events?.storyReviewCount ?? 0) > 0 ||
      (manifest.tracks.events?.storyReviewSourceCount ?? 0) > 0)
  ) {
    tracks.push('events');
  }
  return tracks;
}

/** settings.json 是否含 [REDACTED] 脱敏占位（precheck 警告用） */
export function hasRedactedPlaceholder(value: unknown): boolean {
  if (value === '[REDACTED]') return true;
  if (value === null || value === undefined || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some(hasRedactedPlaceholder);
  return Object.values(value as Record<string, unknown>).some(hasRedactedPlaceholder);
}
