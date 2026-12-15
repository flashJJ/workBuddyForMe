/**
 * 备份 events 轨序列化（v1.7 起；v2.0/v2.6 加法负载）：
 * assistants / schedules / usage / triggers / characterCards / stageScenes /
 * meetings / meetingMessages / relationshipMilestones / modInstalls / vrmAvatars /
 * memories / meetingConclusions / meetingActionItems（v2.6）。
 *
 * v2.0 M5 红线：vrmAvatars.json 只含元数据引用（id/name/fileRef/byteLength/meta/
 * createdAt），绝不打包 .vrm 二进制——恢复后引用可能悬空，由 restore 端给 warning
 * 提示用户重新导入 VRM（05 §3.2 / G5）。
 */
import {
  createAssistantRepository,
  createCharacterCardRepository,
  createEventTriggerRepository,
  createEventUsageRepository,
  createMeetingConclusionRepository,
  createMeetingRepository,
  createMemoryRepository,
  createModInstallRepository,
  createRelationshipMilestoneRepository,
  createScheduledTaskRepository,
  createStageSceneRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import type { BackupManifest } from '@wbfm/shared/backup';
import { computeNextRunMs } from '../../scheduler/next-run';
import { serializeWorkspaceTrack } from './export-workspace';
import { serializeSelfTrack } from './export-self-track';
import { serializeMeetingMemoryTrack } from './export-meeting-memory';
import { serializeMeetingKnowledgeTrack } from './export-meeting-knowledge';
import { serializeStoryLineTrack } from './export-story-line';

export type EventsTrackManifest = NonNullable<BackupManifest['tracks']['events']>;

interface RawVrmRow {
  id: string;
  name: string;
  file_ref: string;
  byte_length: number;
  meta_json: string;
  created_at: string;
  voice_sid: number | null;
}

/** vrmAvatars 备份条目：元数据引用形态（与 VrmAvatar 同形，不带字节） */
export interface BackupVrmAvatarEntry {
  id: string;
  name: string;
  fileRef: string;
  byteLength: number;
  meta: unknown;
  /** v4.6：用户绑定的声线；旧备份缺省 null */
  voiceSid?: number | null;
  createdAt: string;
}

interface RawMotionRow {
  id: string; name: string; file_ref: string; byte_length: number;
  source: string | null; note: string | null; entry_key: string | null;
  segment: string; mood: string; min_relationship_level: number | null;
  created_at: string; canonical_id: string | null; checksum: string | null;
  performance_json: string | null; updated_at: string | null;
}

export interface EventsTrackPayload {
  files: Record<string, string>;
  manifest: EventsTrackManifest;
  total: number;
}

function readVrmAvatarRefs(db: DatabaseInstance): BackupVrmAvatarEntry[] {
  // vrm_avatars 无独立仓储（v030 起服务直连 SQL）；备份内联只读 SELECT，
  // 不经过 VrmAvatarService（其构造会 mkdir 数据目录）。
  const rows = db
    .prepare(
      `SELECT id, name, file_ref, byte_length, meta_json, created_at, voice_sid
         FROM vrm_avatars ORDER BY created_at DESC`,
    )
    .all() as RawVrmRow[];
  return rows.map((row) => {
    let meta: unknown = {};
    try {
      meta = JSON.parse(row.meta_json || '{}');
    } catch {
      meta = {};
    }
    return {
      id: row.id,
      name: row.name,
      fileRef: row.file_ref,
      byteLength: row.byte_length,
      meta,
      voiceSid: row.voice_sid ?? null,
      createdAt: row.created_at,
    };
  });
}

/** v7.4：仅导出动作元数据；坏 performance 标记无效，由恢复端安全跳过该行。 */
function readMotionAssetRefs(db: DatabaseInstance) {
  const rows = db.prepare(
    `SELECT id, name, file_ref, byte_length, source, note, entry_key, segment, mood,
            min_relationship_level, created_at, canonical_id, checksum,
            performance_json, updated_at
       FROM motion_assets ORDER BY created_at DESC`,
  ).all() as RawMotionRow[];
  return rows.map((row) => {
    let performance: Record<string, unknown> = {};
    let performanceValid = true;
    try {
      const raw = row.performance_json ?? '{}';
      // 防止人工写入的超深/超大 JSON 在 JSON.stringify 整份归档时才抛 RangeError。
      if (raw.length > 256_000) throw new Error('performance JSON too large');
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        performanceValid = false;
      } else {
        const candidate = parsed as Record<string, unknown>;
        JSON.stringify(candidate);
        performance = candidate;
      }
    } catch {
      performanceValid = false;
    }
    return {
      id: row.id, name: row.name, fileRef: row.file_ref, byteLength: row.byte_length,
      source: row.source, note: row.note, entryKey: row.entry_key, segment: row.segment,
      mood: row.mood, minRelationshipLevel: row.min_relationship_level, createdAt: row.created_at,
      canonicalId: row.canonical_id, checksum: row.checksum,
      performance, performanceValid, updatedAt: row.updated_at,
    };
  });
}

export function stripRuntimeSourceAvailability<T extends { knowledgeRefs?: unknown[] }>(messages: T[]): T[] {
  return messages.map((message) => message.knowledgeRefs ? { ...message, knowledgeRefs: message.knowledgeRefs
    .map((ref) => {
      if (!ref || typeof ref !== 'object') return ref;
      const { available: _available, ...persisted } = ref as { available?: boolean };
      return persisted;
    }) } : message);
}

export function serializeEventsTrack(db: DatabaseInstance): EventsTrackPayload {
  const assistantsRepo = createAssistantRepository(db);
  const scheduledTaskRepo = createScheduledTaskRepository(db, { computeNextRunMs });
  const usageRepo = createEventUsageRepository(db);
  const triggerRepo = createEventTriggerRepository(db);
  const cardsRepo = createCharacterCardRepository(db);
  const stageScenesRepo = createStageSceneRepository(db);
  const meetingRepo = createMeetingRepository(db);
  const conclusionRepo = createMeetingConclusionRepository(db);
  const memoryRepo = createMemoryRepository(db);
  const milestoneRepo = createRelationshipMilestoneRepository(db);
  const modInstallRepo = createModInstallRepository(db);

  const customAssistants = assistantsRepo.list().filter((assistant) => !assistant.isBuiltin);
  const schedules = scheduledTaskRepo.listAll();
  const usage = usageRepo.listAll({ sinceMs: Date.now() - 90 * 24 * 3600_000 });
  const triggers = triggerRepo.list();
  const cards = cardsRepo.list();
  const stageScenes = stageScenesRepo.list();
  const meetings = meetingRepo.list();
  // available 是目标库读取时的文档存在性视图，不属于可移植引用；导出必须剥离。
  const meetingMessages = stripRuntimeSourceAvailability(
    meetings.flatMap((meeting) => meetingRepo.listMessages(meeting.id)));
  // v2.6：会议结论/行动项随会议归档；行动项保留回链 id（目标库缺提醒/Flow run 时不阻断）
  const meetingConclusions = meetings
    .map((meeting) => conclusionRepo.getConclusion(meeting.id))
    .filter((item) => item !== null);
  const meetingActionItems = meetings.flatMap((meeting) =>
    conclusionRepo.listActionItems(meeting.id),
  );
  // v2.6：长期记忆含来源消息与召回次数；向量不入档（恢复后按需重新嵌入）
  const memories = memoryRepo.list({ limit: 100_000 });
  const milestones = milestoneRepo.listAll();
  const modInstalls = modInstallRepo.listAll();
  const vrmAvatars = readVrmAvatarRefs(db);
  const motionAssets = readMotionAssetRefs(db);
  const workspace = serializeWorkspaceTrack(db);
  // v5.11：她的自我（档案/记忆/心愿/反思/策略/纪念日）；审计流水不入档
  const self = serializeSelfTrack(db);
  // v6.20：会议记忆设置/批次/候选（含接收者）/来源/正式授权
  const meetingMemory = serializeMeetingMemoryTrack(db);
  const meetingKnowledge = serializeMeetingKnowledgeTrack(db);
  const storyLine = serializeStoryLineTrack(db);

  const files: Record<string, string> = {
    'events.json': JSON.stringify(
      { assistants: customAssistants, schedules, usage, triggers },
      null,
      2,
    ),
    'characterCards.json': JSON.stringify(cards, null, 2),
    'stageScenes.json': JSON.stringify(stageScenes, null, 2),
    'meetings.json': JSON.stringify(meetings, null, 2),
    'meetingMessages.json': JSON.stringify(meetingMessages, null, 2),
    'relationshipMilestones.json': JSON.stringify(milestones, null, 2),
    'modInstalls.json': JSON.stringify(modInstalls, null, 2),
    'vrmAvatars.json': JSON.stringify(vrmAvatars, null, 2),
    'motionAssets.json': JSON.stringify(motionAssets, null, 2),
    'memories.json': JSON.stringify(memories, null, 2),
    'memoryWorkspace.json': workspace.json,
    'meetingConclusions.json': JSON.stringify(meetingConclusions, null, 2),
    'meetingActionItems.json': JSON.stringify(meetingActionItems, null, 2),
    'self.json': self.json,
    ...meetingMemory.files,
    ...meetingKnowledge.files,
    ...storyLine.files,
  };

  const manifest: EventsTrackManifest = {
    files: 'events.json',
    scheduleCount: schedules.length,
    usageCount: usage.length,
    assistantCount: customAssistants.length,
    triggerCount: triggers.length,
    cardCount: cards.length,
    stageSceneCount: stageScenes.length,
    meetingCount: meetings.length,
    meetingMessageCount: meetingMessages.length,
    relationshipMilestoneCount: milestones.length,
    modInstallCount: modInstalls.length,
    vrmAvatarCount: vrmAvatars.length,
    motionAssetCount: motionAssets.length,
    memoryCount: memories.length,
    meetingConclusionCount: meetingConclusions.length,
    meetingActionItemCount: meetingActionItems.length,
    meetingMemorySettingCount: meetingMemory.counts.settings,
    meetingMemoryBatchCount: meetingMemory.counts.batches,
    meetingMemoryCandidateCount: meetingMemory.counts.candidates,
    meetingMemorySourceCount: meetingMemory.counts.sources,
    meetingMemoryGrantCount: meetingMemory.counts.grants,
    meetingMemorySnapshot: true,
    meetingKnowledgeGrantCount: meetingKnowledge.counts.grants,
    storyEventCount: storyLine.counts.events,
    storyThreadCount: storyLine.counts.threads,
    storyMigrationCount: storyLine.counts.migrations,
    storyReviewCount: storyLine.counts.reviews,
    storyReviewSourceCount: storyLine.counts.reviewSources,
    workspaceFileCount: workspace.fileCount,
    workspaceRevisionCount: workspace.revisionCount,
    workspaceBytes: workspace.bytes,
    selfProfileCount: self.counts.profiles,
    selfMemoryCount: self.counts.memories,
    selfDesireCount: self.counts.desires,
    selfReflectionCount: self.counts.reflections,
    selfStrategyCount: self.counts.strategies,
    selfDateCount: self.counts.dates,
  };

  const total =
    customAssistants.length +
    schedules.length +
    usage.length +
    triggers.length +
    cards.length +
    stageScenes.length +
    meetings.length +
    meetingMessages.length +
    milestones.length +
    modInstalls.length +
    vrmAvatars.length +
    motionAssets.length +
    memories.length +
    meetingConclusions.length +
    meetingActionItems.length +
    meetingMemory.counts.settings +
    meetingMemory.counts.batches +
    meetingMemory.counts.candidates +
    meetingMemory.counts.sources +
    meetingMemory.counts.grants +
    meetingKnowledge.counts.grants +
    storyLine.counts.events +
    storyLine.counts.threads +
    storyLine.counts.migrations +
    storyLine.counts.reviews +
    storyLine.counts.reviewSources +
    workspace.fileCount +
    self.counts.profiles +
    self.counts.memories +
    self.counts.desires +
    self.counts.reflections +
    self.counts.strategies +
    self.counts.dates;

  return { files, manifest, total };
}
