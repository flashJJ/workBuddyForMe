/**
 * v2.6 M5：events 轨新增负载恢复（备份 schema v7）。
 *
 * 文件：memories.json / meetingConclusions.json / meetingActionItems.json。
 * - 旧档（v6 及更早）缺文件视为空数组；
 * - 全部 INSERT OR IGNORE 幂等，不覆盖目标库已有行；
 * - 会议结论/行动项仅在其会议已存在时恢复；记忆的来源会话/消息可悬空（无外键），
 *   UI 会以「来源会话/消息已删除」降级，不阻断记忆本身。
 * - 记忆向量不入档；恢复后语义召回需重新嵌入（与知识库恢复口径一致）。
 */
import { z } from 'zod';
import {
  MEETING_ACTION_ITEM_SOURCES,
  MEETING_ACTION_ITEM_STATUSES,
} from '@wbfm/shared/schemas';
import { ApiError } from '@wbfm/shared/errors';
import type { DatabaseInstance } from '@wbfm/database';
import { restoreMemories } from './restore-memories';
import { restoreMeetingKnowledgeGrants } from './meeting-memory/restore-knowledge';
import { restoreWorkspace, type WorkspaceBackupPayload } from './restore-workspace';
import {
  emptyMeetingMemoryCounts,
  emptyMeetingMemoryPayloads,
  readMeetingMemoryPayloads,
  restoreMeetingMemory,
  meetingMemoryTotal,
  type MeetingMemoryCounts,
  type MeetingMemoryPayloads,
} from './meeting-memory/restore';
import {
  emptyStoryLineCounts,
  restoreStoryLine,
  type StoryLineRestoreCounts,
  type StoryLineRestorePayload,
} from './story-line';

const conclusionSchema = z.object({
  meetingId: z.string().min(1),
  summary: z.string(),
  decisions: z.array(z.string()),
  openQuestions: z.array(z.string()),
  modelId: z.string().nullable().optional(),
  generatedAt: z.string().min(1),
  editedAt: z.string().nullable().optional(),
});

const actionItemSchema = z.object({
  id: z.string().min(1),
  meetingId: z.string().min(1),
  content: z.string().min(1),
  ownerLabel: z.string().optional(),
  ownerMemberId: z.string().nullable().optional(),
  dueAt: z.string().nullable().optional(),
  status: z.enum(MEETING_ACTION_ITEM_STATUSES),
  source: z.enum(MEETING_ACTION_ITEM_SOURCES),
  sourceTurnId: z.string().nullable().optional(),
  linkedReminderId: z.string().nullable().optional(),
  linkedFlowRunId: z.string().nullable().optional(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});

export interface ProvenanceTrackPayloads {
  memories: unknown[];
  meetingConclusions: unknown[];
  meetingActionItems: unknown[];
  workspace: WorkspaceBackupPayload;
  /** v11；直接调用旧测试夹具时可省略，按空数组处理 */
  meetingMemory?: MeetingMemoryPayloads;
  /** v7.3：缺文件 undefined = 旧档，不覆盖目标库授权；空数组 = 明确空快照 */
  meetingKnowledgeGrants?: unknown[];
  storyLine?: StoryLineRestorePayload;
}

export interface ProvenanceRestoreCounts {
  memories: { imported: number; skipped: number };
  meetingConclusions: { imported: number; skipped: number };
  meetingActionItems: { imported: number; skipped: number };
  workspace: { imported: number; skipped: number };
  /** v11；旧调用方手工构造计数时可省略 */
  meetingMemory?: MeetingMemoryCounts;
  meetingKnowledge?: { imported: number; skipped: number };
  storyLine?: StoryLineRestoreCounts;
}

function readArray(buf: Buffer | undefined, filename: string): unknown[] {
  if (!buf) return [];
  try {
    const parsed = JSON.parse(buf.toString('utf-8')) as unknown;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    throw new ApiError('VALIDATION_ERROR', `${filename} 解析失败，归档可能已损坏`);
  }
}

export function readProvenancePayloads(files: ReadonlyMap<string, Buffer>): ProvenanceTrackPayloads {
  return {
    memories: readArray(files.get('memories.json'), 'memories.json'),
    meetingConclusions: readArray(files.get('meetingConclusions.json'), 'meetingConclusions.json'),
    meetingActionItems: readArray(files.get('meetingActionItems.json'), 'meetingActionItems.json'),
    workspace: readWorkspace(files.get('memoryWorkspace.json')),
    meetingMemory: readMeetingMemoryPayloads(files),
    meetingKnowledgeGrants: files.has('meetingKnowledgeGrants.json')
      ? readArray(files.get('meetingKnowledgeGrants.json'), 'meetingKnowledgeGrants.json')
      : undefined,
    storyLine: {
      events: readArray(files.get('storyEvents.json'), 'storyEvents.json'),
      threads: readArray(files.get('storyThreads.json'), 'storyThreads.json'),
      migrations: readArray(files.get('storyMigrations.json'), 'storyMigrations.json'),
      reviews: readArray(files.get('storyReviews.json'), 'storyReviews.json'),
      reviewSources: readArray(files.get('storyReviewSources.json'), 'storyReviewSources.json'),
    },
  };
}

function readWorkspace(buf: Buffer | undefined): WorkspaceBackupPayload {
  const empty: WorkspaceBackupPayload = {
    nodes: [],
    revisions: [],
    links: [],
    reviews: [],
    events: [],
  };
  if (!buf) return empty;
  try {
    const parsed = JSON.parse(buf.toString('utf-8')) as Partial<WorkspaceBackupPayload>;
    return {
      nodes: Array.isArray(parsed.nodes) ? parsed.nodes : [],
      revisions: Array.isArray(parsed.revisions) ? parsed.revisions : [],
      links: Array.isArray(parsed.links) ? parsed.links : [],
      reviews: Array.isArray(parsed.reviews) ? parsed.reviews : [],
      events: Array.isArray(parsed.events) ? parsed.events : [],
    };
  } catch {
    throw new ApiError('VALIDATION_ERROR', 'memoryWorkspace.json 解析失败，归档可能已损坏');
  }
}

/** 恢复 v2.6 负载（须在会议恢复之后、同事务内调用） */
export function restoreProvenance(
  db: DatabaseInstance,
  payloads: ProvenanceTrackPayloads,
  options: {
    reconcileMeetingMemory?: boolean; chainId?: string;
    fullMeetingMemorySnapshot?: boolean; trackExistingGrants?: boolean;
  } = {},
): ProvenanceRestoreCounts {
  const counts: ProvenanceRestoreCounts = {
    memories: { imported: 0, skipped: 0 },
    meetingConclusions: { imported: 0, skipped: 0 },
    meetingActionItems: { imported: 0, skipped: 0 },
    workspace: { imported: 0, skipped: 0 },
    meetingMemory: emptyMeetingMemoryCounts(),
    storyLine: emptyStoryLineCounts(),
  };
  const meetingExists = db.prepare(`SELECT 1 FROM meetings WHERE id = ?`);
  const insertConclusion = db.prepare(
    `INSERT OR IGNORE INTO meeting_conclusions(
       meeting_id, summary, decisions_json, open_questions_json, model_id,
       generated_at, edited_at)
     VALUES (
       @meetingId, @summary, @decisions, @openQuestions, @modelId,
       @generatedAt, @editedAt)`,
  );
  const insertActionItem = db.prepare(
    `INSERT OR IGNORE INTO meeting_action_items(
       id, meeting_id, content, owner_label, owner_member_id, due_at, status, source,
       source_turn_id, linked_reminder_id, linked_flow_run_id, created_at, updated_at)
     VALUES (
       @id, @meetingId, @content, @ownerLabel, @ownerMemberId, @dueAt, @status, @source,
       @sourceTurnId, @linkedReminderId, @linkedFlowRunId, @createdAt, @updatedAt)`,
  );

  const restoredMemoryIds = new Set<string>();
  counts.memories = restoreMemories(db, payloads.memories, (id) => restoredMemoryIds.add(id));

  // 2. 会议结论：会议不存在则跳过（不产生悬空结论）
  for (const raw of payloads.meetingConclusions) {
    const parsed = conclusionSchema.safeParse(raw);
    if (!parsed.success || !meetingExists.get(parsed.data.meetingId)) {
      counts.meetingConclusions.skipped++;
      continue;
    }
    const d = parsed.data;
    try {
      const result = insertConclusion.run({
        meetingId: d.meetingId,
        summary: d.summary,
        decisions: JSON.stringify(d.decisions),
        openQuestions: JSON.stringify(d.openQuestions),
        modelId: d.modelId ?? null,
        generatedAt: d.generatedAt,
        editedAt: d.editedAt ?? null,
      });
      if (result.changes > 0) counts.meetingConclusions.imported++;
      else counts.meetingConclusions.skipped++;
    } catch {
      counts.meetingConclusions.skipped++;
    }
  }

  // 3. 行动项：会议不存在则跳过；保留状态/回链 id
  for (const raw of payloads.meetingActionItems) {
    const parsed = actionItemSchema.safeParse(raw);
    if (!parsed.success || !meetingExists.get(parsed.data.meetingId)) {
      counts.meetingActionItems.skipped++;
      continue;
    }
    const d = parsed.data;
    try {
      const result = insertActionItem.run({
        id: d.id,
        meetingId: d.meetingId,
        content: d.content,
        ownerLabel: d.ownerLabel ?? '',
        ownerMemberId: d.ownerMemberId ?? null,
        dueAt: d.dueAt ?? null,
        status: d.status,
        source: d.source,
        sourceTurnId: d.sourceTurnId ?? null,
        linkedReminderId: d.linkedReminderId ?? null,
        linkedFlowRunId: d.linkedFlowRunId ?? null,
        createdAt: d.createdAt,
        updatedAt: d.updatedAt,
      });
      if (result.changes > 0) counts.meetingActionItems.imported++;
      else counts.meetingActionItems.skipped++;
    } catch {
      counts.meetingActionItems.skipped++;
    }
  }

  // 4. 记忆工作区：节点/版本/链接/复核/事件；旧档缺文件按空工作区
  const workspace = restoreWorkspace(db, payloads.workspace);
  counts.workspace.imported = workspace.imported;
  counts.workspace.skipped = workspace.skipped;

  // 5. 会议记忆：须在会议与长期记忆之后；旧调用缺整组负载时为空操作
  const meetingMemory = restoreMeetingMemory(
    db,
    payloads.meetingMemory ?? emptyMeetingMemoryPayloads(),
    restoredMemoryIds,
    {
      reconcile: options.reconcileMeetingMemory === true,
      ...(options.chainId ? { chainId: options.chainId } : {}),
      full: options.fullMeetingMemorySnapshot === true,
      trackExistingGrants: options.trackExistingGrants === true,
    },
  );
  counts.meetingMemory = meetingMemory;
  if (payloads.meetingKnowledgeGrants !== undefined) {
    counts.meetingKnowledge = restoreMeetingKnowledgeGrants(db, payloads.meetingKnowledgeGrants);
  }
  counts.storyLine = restoreStoryLine(db, payloads.storyLine ?? {
    events: [], threads: [], migrations: [], reviews: [], reviewSources: [],
  });

  return counts;
}

/** events 轨进度分子：v2.6 三类负载 + v5.3 工作区的导入+跳过总数 */
export function provenanceTotal(counts: ProvenanceRestoreCounts): number {
  return (
    counts.memories.imported + counts.memories.skipped +
    counts.meetingConclusions.imported + counts.meetingConclusions.skipped +
    counts.meetingActionItems.imported + counts.meetingActionItems.skipped +
    counts.workspace.imported + counts.workspace.skipped +
    (counts.meetingMemory ? meetingMemoryTotal(counts.meetingMemory) : 0) +
    (counts.meetingKnowledge ? counts.meetingKnowledge.imported + counts.meetingKnowledge.skipped : 0) +
    Object.values(counts.storyLine ?? {}).reduce(
      (sum, group) => sum + group.imported + group.skipped, 0,
    )
  );
}
