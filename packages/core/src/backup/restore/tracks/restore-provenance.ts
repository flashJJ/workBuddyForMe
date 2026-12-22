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
import type { DatabaseInstance } from '@wbfm/database';
import { restoreMemories } from './restore-memories';
import { restoreMeetingKnowledgeGrants } from './meeting-memory/restore-knowledge';
import { restoreWorkspace } from './restore-workspace';
import {
  emptyMeetingMemoryCounts,
  emptyMeetingMemoryPayloads,
  restoreMeetingMemory,
  meetingMemoryTotal,
} from './meeting-memory/restore';
import { emptyStoryLineCounts, restoreStoryLine } from './story-line';
import {
  actionItemSchema,
  conclusionSchema,
  type ProvenanceRestoreCounts,
  type ProvenanceTrackPayloads,
} from './provenance/provenance-payloads';

export { readProvenancePayloads } from './provenance/provenance-payloads';
export type {
  ProvenanceRestoreCounts,
  ProvenanceTrackPayloads,
} from './provenance/provenance-payloads';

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
