import { z } from 'zod';
import { operationBindingSchema } from '../agent/agent-binding';

/**
 * v2.13 M3：执行审计账本契约。
 * - 事件种类 / 主体 / 决策固定枚举，服务端与页面共用；
 * - 查询只按 seq 游标向后翻，不提供删除 / 修改语义；
 * - 完整性校验返回首个断链 seq。
 */

export const AUDIT_EVENT_KINDS = [
  'policy_updated',
  'policy_denied',
  'approval_requested',
  'approval_granted',
  'approval_denied',
  'approval_timeout',
  'binding_drift',
  'run_started',
  'run_finished',
  'scheduled_run_started',
  'scheduled_run_finished',
  'unattended_blocked',
  'skill_version_deleted',
  'secrets_rotated',
  'audit_verified',
  'flow_compensation_scheduled',
  'flow_compensation_exhausted',
  'flow_retention_cleanup',
  'flow_agent_tool_denied',
  'workspace_roots_updated',
  'file_path_denied',
  'file_snapshot_created',
  'file_rollback_applied',
  'file_snapshot_cleanup',
  'sandbox_host_started',
  'sandbox_host_stopped',
  'sandbox_degraded',
  'sandbox_denied',
  'sandbox_task_finished',
  'story_thread_created',
  'story_thread_updated',
  'story_event_linked',
  'story_event_forgotten',
  'story_review_generated',
  'story_review_updated',
  'story_review_confirmed',
  'story_review_discarded',
  'story_review_invalidated',
  'meeting_capability_updated',
  'meeting_tool_denied',
  // v7.10 Task 0：桌面票/在线核销/结果未知与审批 resolve 审计（加法枚举，无表/列变更）
  'action_ticket_issued',
  'action_ticket_redeemed',
  'action_ticket_denied',
  'action_ticket_cancelled',
  'action_outcome_unknown',
  'approval_resolved',
  // v7.36-22：能力包安装后的显式只读工具绑定审计（加法枚举，无表/列变更）
  'capability_bound',
  // v7.37：语音/文本统一任务控制意图路由审计（加法枚举，无表/列变更，不落原文）
  'task_control_intent',
  // v7.56：WBFM Ops 控制面命令审计（加法枚举，只记命令 id/来源/状态，不落参数敏感正文）
  'ops_command',
  // v7.70 SEC-03：调试台工具执行审计（只读/拒绝都记；不落参数正文）
  'debug_tool_executed',
  // v7.70 SEC-02：能力包安装审计（kind/version/签名状态；不落包正文）
  'capability_installed',
  // v7.70 SEC-02：能力包安装失败审计（校验/确认/落库失败；不落包正文）
  'capability_install_failed',
  // v7.70 ARC-01：VRM 删除审计（默认保留自我域数据；记录保留条数供追溯不可达数据）
  'vrm_avatar_deleted',
] as const;

export type AuditEventKind = (typeof AUDIT_EVENT_KINDS)[number];
export const auditEventKindSchema = z.enum(AUDIT_EVENT_KINDS);

export const AUDIT_ACTORS = ['user', 'agent', 'system'] as const;
export type AuditActor = (typeof AUDIT_ACTORS)[number];
export const auditActorSchema = z.enum(AUDIT_ACTORS);

export const AUDIT_DECISIONS = ['allow', 'deny', 'ask'] as const;
export type AuditDecision = (typeof AUDIT_DECISIONS)[number];
export const auditDecisionSchema = z.enum(AUDIT_DECISIONS);

/** 首条事件的 prev_hash 哨兵 */
export const AUDIT_GENESIS_HASH = 'GENESIS';

export const AUDIT_CHAIN_BROKEN = 'AUDIT_CHAIN_BROKEN';
export const AUDIT_UNAVAILABLE = 'AUDIT_UNAVAILABLE';

export const auditEventViewSchema = z.object({
  id: z.string(),
  seq: z.number().int().positive(),
  createdAt: z.string(),
  kind: auditEventKindSchema,
  actor: auditActorSchema,
  runId: z.string().nullable(),
  conversationId: z.string().nullable(),
  tool: z.string().nullable(),
  decision: auditDecisionSchema.nullable(),
  reasonCode: z.string().nullable(),
  policyHash: z.string().nullable(),
  binding: operationBindingSchema.nullable(),
  outcome: z.string().nullable(),
  prevHash: z.string(),
  hash: z.string(),
});

export type AuditEventView = z.infer<typeof auditEventViewSchema>;

/** GET /api/audit/events：createdAt 闭区间，seq 游标向后翻页 */
export const auditQuerySchema = z.object({
  from: z.string().min(1).optional(),
  to: z.string().min(1).optional(),
  kind: auditEventKindSchema.optional(),
  runId: z.string().min(1).optional(),
  cursor: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export type AuditQuery = z.infer<typeof auditQuerySchema>;

export const auditVerifyResultSchema = z.object({
  ok: z.boolean(),
  checked: z.number().int().nonnegative(),
  firstBrokenSeq: z.number().int().positive().nullable(),
});

export type AuditVerifyResult = z.infer<typeof auditVerifyResultSchema>;
