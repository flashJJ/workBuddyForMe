import { z } from 'zod';
import { MEMORY_WORKSPACE_MAX_FILE_BYTES, MEMORY_WORKSPACE_MAX_PATH_LENGTH } from '../constants';

/**
 * v5.3 虚拟记忆工作区路径契约：
 * - 只允许 global.md、wiki/index.md、topics/<slug>.md、wiki/<slug>.md、journal/<YYYY-MM>.md；
 * - slug = [a-z0-9][a-z0-9_-]{0,31}；
 * - 不允许 `..`、反斜杠、嵌套子目录或控制字符。
 */
const WORKSPACE_PATH_RE =
  /^\/memory\/(?:global\.md|wiki\/index\.md|topics\/[a-z0-9][a-z0-9_-]{0,31}\.md|wiki\/[a-z0-9][a-z0-9_-]{0,31}\.md|journal\/\d{4}-\d{2}\.md)$/;

export const workspacePathSchema = z
  .string()
  .trim()
  .min(1)
  .max(MEMORY_WORKSPACE_MAX_PATH_LENGTH)
  .regex(WORKSPACE_PATH_RE, '工作区路径不合法');

export const workspaceContentSchema = z.string().max(MEMORY_WORKSPACE_MAX_FILE_BYTES);

export const workspaceWriteSchema = z.object({
  path: workspacePathSchema,
  content: workspaceContentSchema,
  expectedVersion: z.number().int().positive().optional(),
});

export const workspaceAppendSchema = z.object({
  path: workspacePathSchema,
  content: workspaceContentSchema,
});

export const workspaceLinkSchema = z.object({
  fromPath: workspacePathSchema,
  toPath: workspacePathSchema,
});

export const workspaceRestoreSchema = z.object({
  path: workspacePathSchema,
  version: z.number().int().positive(),
});

export const workspaceReviewResolveSchema = z.object({
  status: z.enum(['approved', 'rejected']),
});

/** v5.4 T2：批量合并（至少 3 页）与跨助手导入，提交只建复核项、不落盘 */
export const workspaceBulkMergeSchema = z.object({
  paths: z.array(workspacePathSchema).min(3).max(20),
  targetPath: workspacePathSchema,
});

export const workspaceCrossImportSchema = z.object({
  sourceAssistantId: z.string().trim().min(1),
  paths: z.array(workspacePathSchema).min(1).max(50),
});

/** v5.5 T2：硬约束新增/修改与固定项切换，永不自动 */
export const workspaceConstraintReviewSchema = z.object({
  kind: z.literal('constraint'),
  content: z.string().trim().min(1).max(500),
  subjectKey: z.string().trim().min(1).max(120).optional(),
  reason: z.string().max(300).optional(),
});

export const workspacePinnedReviewSchema = z.object({
  kind: z.literal('pinned'),
  memoryId: z.string().min(1),
  pinned: z.boolean(),
  reason: z.string().max(300).optional(),
});

export const workspaceT2ChangeSchema = z.discriminatedUnion('kind', [
  workspaceConstraintReviewSchema,
  workspacePinnedReviewSchema,
]);

export type WorkspaceT2ChangeInput = z.infer<typeof workspaceT2ChangeSchema>;

/** v5.4：版本 diff 与 Markdown 导入 */
export const workspaceDiffQuerySchema = z.object({
  path: workspacePathSchema,
  from: z.coerce.number().int().positive(),
  to: z.coerce.number().int().positive().optional(),
});

export const workspaceImportOptionsSchema = z.object({
  target: z.enum(['topics', 'wiki']).default('topics'),
  conflict: z.enum(['new', 'overwrite']).default('new'),
  confirmOverwrite: z.boolean().default(false),
});

export const workspaceUndoSchema = z.object({
  eventId: z.string().trim().min(1),
});

export const memoryDreamRunSchema = z.object({
  force: z.boolean().optional(),
});

export type WorkspacePath = z.infer<typeof workspacePathSchema>;
