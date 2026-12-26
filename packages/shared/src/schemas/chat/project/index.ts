import { z } from 'zod';

/** v7.40：项目约定长度上限（仅约定 / 背景数据，不授予权限） */
export const PROJECT_INSTRUCTIONS_MAX = 2000;

const projectName = z.string().trim().min(1, '项目名称不能为空').max(60, '项目名称最多 60 字符');
const projectEmoji = z.string().trim().max(16).nullable().optional();
const projectColor = z.string().trim().max(32).nullable().optional();
const projectDescription = z.string().trim().max(500, '项目描述最多 500 字符').optional();
const projectInstructions = z
  .string()
  .trim()
  .max(PROJECT_INSTRUCTIONS_MAX, `项目指令最多 ${PROJECT_INSTRUCTIONS_MAX} 字符`)
  .optional();
const projectDefaultAssistant = z.string().trim().min(1).nullable().optional();
const projectKnowledgeIds = z.array(z.string().trim().min(1)).max(20, '最多绑定 20 个知识库').optional();
/** v7.42：本地工作目录（仅路径绑定；服务端校验绝对路径 / 目录存在 / 敏感目录，空白或 null 解绑） */
const projectWorkingDirectory = z
  .string()
  .trim()
  .max(500, '工作目录最多 500 字符')
  .nullable()
  .optional();

export const projectCreateSchema = z.object({
  name: projectName,
  emoji: projectEmoji,
  color: projectColor,
  description: projectDescription,
  instructions: projectInstructions,
  defaultAssistantId: projectDefaultAssistant,
  knowledgeBaseIds: projectKnowledgeIds,
  workingDirectory: projectWorkingDirectory,
  pinned: z.boolean().optional(),
  archivedAt: z.string().trim().nullable().optional(),
});
export type ProjectCreateInput = z.infer<typeof projectCreateSchema>;

export const projectUpdateSchema = z
  .object({
    name: projectName.optional(),
    emoji: projectEmoji,
    color: projectColor,
    description: projectDescription,
    instructions: projectInstructions,
    defaultAssistantId: projectDefaultAssistant,
    knowledgeBaseIds: projectKnowledgeIds,
    workingDirectory: projectWorkingDirectory,
    pinned: z.boolean().optional(),
    archivedAt: z.string().trim().nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, '至少提供一个更新字段');
export type ProjectUpdateInput = z.infer<typeof projectUpdateSchema>;

/** v7.41：把未分组工作会话批量显式归入项目（可按助手筛选；不覆盖已归属） */
export const projectAssignHistorySchema = z.object({
  assistantId: z.string().trim().min(1).nullable().optional(),
});
export type ProjectAssignHistoryInput = z.infer<typeof projectAssignHistorySchema>;
