import { z } from 'zod';

/** v5.3：备份 events 轨清单（从 backup.ts 拆出，避免单文件超行）。 */
export const eventsTrackManifestSchema = z.object({
  files: z.string(),
  scheduleCount: z.number().int().min(0),
  usageCount: z.number().int().min(0),
  assistantCount: z.number().int().min(0),
  /** v1.7 M5：自定义短语触发器（同轨加法字段；v3 早期归档缺省 0） */
  triggerCount: z.number().int().min(0).optional(),
  /** v1.8：角色卡条数（负载文件 characterCards.json；v3 归档缺省 0） */
  cardCount: z.number().int().min(0).optional(),
  /** v1.9 M1：舞台场景条数（stageScenes.json；v4 及更早归档缺省 0） */
  stageSceneCount: z.number().int().min(0).optional(),
  /** v1.9 M3：会议与会议消息条数（meetings.json/meetingMessages.json；缺省 0） */
  meetingCount: z.number().int().min(0).optional(),
  meetingMessageCount: z.number().int().min(0).optional(),
  /** v2.0 M2：共同里程碑条数（relationshipMilestones.json；v5 及更早缺省 0） */
  relationshipMilestoneCount: z.number().int().min(0).optional(),
  /** v2.0 M5：mod 包安装记录条数（modInstalls.json；v5 及更早缺省 0） */
  modInstallCount: z.number().int().min(0).optional(),
  /** v2.0 M5：VRM 形象引用条数（vrmAvatars.json，仅元数据不带二进制；缺省 0） */
  vrmAvatarCount: z.number().int().min(0).optional(),
  /** v7.4：VRMA 待机动作元数据引用条数（motionAssets.json，不含动作二进制；旧档缺省 0） */
  motionAssetCount: z.number().int().min(0).optional(),
  /** v2.6：长期记忆条数（memories.json；v6 及更早缺省 0） */
  memoryCount: z.number().int().min(0).optional(),
  /** v2.6：会议结论条数（meetingConclusions.json；v6 及更早缺省 0） */
  meetingConclusionCount: z.number().int().min(0).optional(),
  /** v2.6：会议行动项条数（meetingActionItems.json；v6 及更早缺省 0） */
  meetingActionItemCount: z.number().int().min(0).optional(),
  /** v5.3：记忆工作区（memoryWorkspace.json；旧档缺省 0） */
  workspaceFileCount: z.number().int().min(0).optional(),
  workspaceRevisionCount: z.number().int().min(0).optional(),
  workspaceBytes: z.number().int().min(0).optional(),
  /** v6.20：会议记忆设置/批次/候选（含接收者）/来源/正式授权；v10 及更早缺省 0 */
  meetingMemorySettingCount: z.number().int().min(0).optional(),
  meetingMemoryBatchCount: z.number().int().min(0).optional(),
  meetingMemoryCandidateCount: z.number().int().min(0).optional(),
  meetingMemorySourceCount: z.number().int().min(0).optional(),
  meetingMemoryGrantCount: z.number().int().min(0).optional(),
  /** v6.20：五类会议记忆文件为完整快照；增量段据此对账，旧增量缺省 false */
  meetingMemorySnapshot: z.boolean().optional(),
  /** v7.3：会议级知识授权；旧档缺省 0，恢复时不覆盖目标库现有授权 */
  meetingKnowledgeGrantCount: z.number().int().min(0).optional(),
  /** v6.21：故事事件/线索/迁移标记；v11 及更早缺省 0 */
  storyEventCount: z.number().int().min(0).optional(),
  storyThreadCount: z.number().int().min(0).optional(),
  storyMigrationCount: z.number().int().min(0).optional(),
  /** v7.0：故事回顾及来源依赖；v12 及更早缺省 0 */
  storyReviewCount: z.number().int().min(0).optional(),
  storyReviewSourceCount: z.number().int().min(0).optional(),
  /** v5.11：她的自我（self.json；v5.10 及更早归档缺省 0） */
  selfProfileCount: z.number().int().min(0).optional(),
  selfMemoryCount: z.number().int().min(0).optional(),
  selfDesireCount: z.number().int().min(0).optional(),
  selfReflectionCount: z.number().int().min(0).optional(),
  selfStrategyCount: z.number().int().min(0).optional(),
  selfDateCount: z.number().int().min(0).optional(),
});

export type EventsTrackManifest = z.infer<typeof eventsTrackManifestSchema>;
