import { z } from 'zod';
import { eventsTrackManifestSchema } from './events';

/** 备份清单版本、轨道枚举与 manifest schema（批次 16 从 backup.ts 外提，守 260 行预警） */
export const CURRENT_BACKUP_SCHEMA_VERSION = 16 as const;

export const backupTrackSchema = z.enum([
  'conversations',
  'knowledge',
  'settings',
  'attachments',
  'skills',
  'tasks',
  'emotion',
  'events',
]);
export type BackupTrack = z.infer<typeof backupTrackSchema>;

export const backupProgressEventSchema = z.object({
  track: backupTrackSchema,
  processed: z.number().int().min(0),
  total: z.number().int().min(0),
  bytesSoFar: z.number().int().min(0).optional(),
});
export type BackupProgressEvent = z.infer<typeof backupProgressEventSchema>;

/** v2.34：归档类型；缺省视为 full（v8 旧归档） */
export const backupArchiveKindSchema = z.enum(['full', 'incremental']);
export type BackupArchiveKind = z.infer<typeof backupArchiveKindSchema>;

export const backupManifestSchema = z.object({
  backupSchemaVersion: z.number().int().positive(),
  appVersion: z.string().describe('源应用 package.json version 字段'),
  createdAt: z.string().datetime(),
  /** 源数据根路径（仅做参考，恢复不依赖） */
  sourceDataRoot: z.string().optional(),
  /** v2.34：归档唯一 id（全量新建，增量继承链） */
  archiveId: z.string().min(1).optional(),
  /** v2.34：归档类型；缺省视为 full（v8 旧归档） */
  kind: backupArchiveKindSchema.optional(),
  /** v2.34：链 id；全量导出新建，增量继承 */
  chainId: z.string().min(1).optional(),
  /** v2.34：链序号（全量固定 0，增量父段 +1） */
  sequence: z.number().int().min(0).optional(),
  /** v2.34：增量父段 archiveId */
  parentArchiveId: z.string().min(1).optional(),
  /** v2.34：导出开始时间，作为下一段增量的 since 下界（宁可重复不可遗漏） */
  startedAt: z.string().datetime().optional(),
  /** v2.34：每轨实际最大 created_at（仅审计；可能只含部分轨道） */
  watermarks: z.record(z.string(), z.string()).optional(),
  tracks: z.object({
    conversations: z.object({
      files: z.string(),
      entryCount: z.number().int().min(0),
      /** v2.34：实际导出的消息条数（v8 及更早缺省，核对时回退会话数） */
      messageCount: z.number().int().min(0).optional(),
      /** v7.40：项目条数（projects.json；schema 15 及更早缺省 0） */
      projectCount: z.number().int().min(0).optional(),
      /** v2.21：分支关联条数（branches.json；v2.20 及更早缺省 0） */
      branchCount: z.number().int().min(0).optional(),
      /** v2.22：分支事件条数（branch-events.json；v2.21 及更早缺省 0） */
      branchEventCount: z.number().int().min(0).optional(),
      /** v2.22：分支事件是否因单分支 200 条上限被截断 */
      branchEventsTruncated: z.boolean().optional(),
    }),
    knowledge: z.object({ files: z.string(), knowledgeBaseCount: z.number().int().min(0), documentCount: z.number().int().min(0) }),
    settings: z.object({ files: z.string() }),
    attachments: z.object({
      files: z.string(),
      entryCount: z.number().int().min(0),
      totalBytes: z.number().int().min(0),
      /** v2.33：引用条数（refs.json；v8 及更早归档缺省 0，恢复后由回填补齐） */
      refCount: z.number().int().min(0).optional(),
    }),
    /** v0.6 新增；旧归档（v0.4/v0.5）无此键，故 optional 保持向前兼容 */
    skills: z.object({ files: z.string(), entryCount: z.number().int().min(0) }).optional(),
    /** v0.7 新增；旧归档无此键，故 optional 保持向前兼容 */
    tasks: z
      .object({
        files: z.string(),
        entryCount: z.number().int().min(0),
        /** v2.32：协作运行条数（agentRuns.json；v7 及更早缺省 0） */
        agentRunCount: z.number().int().min(0).optional(),
        /** v2.32：角色交接条数（agentHandoffs.json；v7 及更早缺省 0） */
        agentHandoffCount: z.number().int().min(0).optional(),
      })
      .optional(),
    /** v1.6 新增：助手情绪/关系状态；v1 旧归档无此键 */
    emotion: z.object({ files: z.string(), entryCount: z.number().int().min(0) }).optional(),
    /** v1.7 新增：自定义助手+提醒+演出流水；v2 及更早归档无此键 */
    events: eventsTrackManifestSchema.optional(),
  }),
  /** 归档整体 SHA-256 摘要（可选，快速校验用） */
  archiveSha256: z.string().optional(),
});
export type BackupManifest = z.infer<typeof backupManifestSchema>;
