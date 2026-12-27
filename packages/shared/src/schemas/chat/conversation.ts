import { z } from 'zod';
import { MAX_CHAT_ATTACHMENTS } from '../../constants/index';

export const conversationCreateSchema = z.object({
  assistantId: z.string().trim().min(1, '必须选择助手'),
  title: z.string().trim().max(120).optional(),
  /** v6.3 M4：work=工作台；pet=桌宠私聊；v7.56：ops=桌宠指挥模式（只读诊断，窄语境+显式授权） */
  kind: z.enum(['work', 'pet', 'ops']).optional(),
  /** v7.40：创建工作台会话时可直接归属项目；私聊会话不允许 */
  projectId: z.string().trim().min(1).nullable().optional(),
});
export type ConversationCreateInput = z.infer<typeof conversationCreateSchema>;

export const conversationUpdateSchema = z
  .object({
    title: z.string().trim().min(1, '标题不能为空').max(120).optional(),
    /** v4.18：会话 token 预算；null=不限制。范围 1k–100M，避免误填 */
    tokenBudget: z.number().int().min(1_000).max(100_000_000).nullable().optional(),
    /** v4.19：会话级备用模型覆盖；null=清除覆盖（跟随助手） */
    fallbackModelId: z.string().trim().min(1).nullable().optional(),
    /** v7.40：会话归属（null=移出项目；私聊会话不允许非空） */
    projectId: z.string().trim().min(1).nullable().optional(),
    pinned: z.boolean().optional(),
    archivedAt: z.string().trim().nullable().optional(),
  })
  .refine(
    (value) =>
      value.title !== undefined ||
      value.tokenBudget !== undefined ||
      value.fallbackModelId !== undefined ||
      value.projectId !== undefined ||
      value.pinned !== undefined ||
      value.archivedAt !== undefined,
    {
      message: '至少提供一个更新字段',
    },
  );
export type ConversationUpdateInput = z.infer<typeof conversationUpdateSchema>;

/**
 * SSE 流式对话入参：conversationId 缺省时由服务端新建会话。
 * v0.3：允许「纯图片」消息（content 为空、attachments 非空）。
 */
export const chatRequestSchema = z
  .object({
    conversationId: z.string().trim().min(1).optional(),
    assistantId: z.string().trim().min(1, '必须选择助手'),
    /** v7.40：仅在新建会话（conversationId 缺省）时生效；已有会话忽略 */
    projectId: z.string().trim().min(1).nullable().optional(),
    content: z.string().trim().max(100_000).default(''),
    /** v0.3：有序图片附件 ID（POST /api/attachments 先行上传） */
    attachments: z
      .array(z.string().trim().min(1))
      .max(MAX_CHAT_ATTACHMENTS, `单条消息最多 ${MAX_CHAT_ATTACHMENTS} 张图片`)
      .optional(),
    /** v0.2：重新生成——沿用上一条用户消息重跑（需已有会话） */
    regenerate: z.boolean().optional(),
    /** v4.18：强制使用助手备用模型（错误态「换备用模型」动作） */
    forceFallback: z.boolean().optional(),
    /** v1.0：语音选项。缺省/tts=false 时行为与 v0.9 完全一致（纯文字） */
    voice: z
      .object({
        /** 是否在文本流之外追加 voice_audio 朗读帧 */
        tts: z.boolean(),
        /** M4.5：按当前虚拟角色选择说话人 sid（多说话人 TTS）；缺省用全局设置 */
        speakerId: z.number().int().min(0).max(102).optional(),
        /** v7.13：目标角色上下文（按角色声音卡取声；缺省用当前 avatarModelId） */
        avatarModelId: z.string().trim().min(1).max(128).optional(),
      })
      .optional(),
  })
  .refine((v) => v.content.length > 0 || (v.attachments?.length ?? 0) > 0, {
    message: '消息内容不能为空',
    path: ['content'],
  });
export type ChatRequest = z.infer<typeof chatRequestSchema>;

/**
 * F8 主动说话请求体：服务端据此跑 skip-history 轻量轮（不写消息）。
 * conversationId 缺省时不带历史开场；voice.tts=true 时与普通对话同样旁路语音帧。
 */
export const proactiveRequestSchema = z.object({
  assistantId: z.string().trim().min(1, '必须选择助手'),
  conversationId: z.string().trim().min(1).optional(),
  voice: z
    .object({
      tts: z.boolean(),
      speakerId: z.number().int().min(0).max(102).optional(),
      /** v7.13：目标角色上下文（按角色声音卡取声；缺省用当前 avatarModelId） */
      avatarModelId: z.string().trim().min(1).max(128).optional(),
    })
    .optional(),
  /** v5.8：客户端已知的静默上下文（安静/专注/睡眠）；服务端仍以开关与配额为准 */
  selfContext: z
    .object({
      quiet: z.boolean().optional(),
      focus: z.boolean().optional(),
      sleeping: z.boolean().optional(),
      /** v5.9：本次发起的呈现通道，仅用于审计（不影响配额） */
      channel: z.enum(['bubble', 'notification']).optional(),
    })
    .optional(),
});
export type ProactiveRequest = z.infer<typeof proactiveRequestSchema>;
