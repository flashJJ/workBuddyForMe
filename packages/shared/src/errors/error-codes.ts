/** 领域错误码 → HTTP 状态码映射（唯一事实源，与 docs/api.md 对应） */
export const ERROR_CODES = {
  VALIDATION_ERROR: 422,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  /** 回顾来源失效；错误 details.review 携带已清空正文的最新审计快照。 */
  STORY_REVIEW_SOURCE_INVALID: 409,
  EMBEDDING_NOT_CONFIGURED: 422,
  UNSUPPORTED_PROVIDER: 501,
  /** 功能通道在当前版本尚未接通（如 v1.4 M1 骨架期的真实角色客户端，M2 接通） */
  NOT_IMPLEMENTED: 501,
  PROVIDER_ERROR: 502,
  PROVIDER_TIMEOUT: 504,
  /** v2.13：审计账本不可写等治理依赖暂不可用（fail-closed） */
  SERVICE_UNAVAILABLE: 503,
  /** v2.14：技能版本快照不存在，无法回退 */
  SKILL_VERSION_MISSING: 409,
  /** v2.15：当前启用版本不可删除 */
  SKILL_VERSION_ACTIVE: 409,
  /** v2.15：仅剩一个版本，不可删除 */
  SKILL_VERSION_LAST: 409,
  /** v2.15：删除技能快照目录失败 */
  SKILL_VERSION_DELETE_FAILED: 500,
  /** v2.15：审计归档区间或事件数超限 */
  AUDIT_ARCHIVE_TOO_LARGE: 422,
  /** v2.15：凭证加密能力不可用 */
  SECRET_ROTATION_UNAVAILABLE: 503,
  /** v2.15：凭证轮换 keyring 写入失败 */
  SECRET_ROTATION_FAILED: 500,
  /** v2.14：技能回退失败（已尝试恢复原目录） */
  SKILL_ROLLBACK_FAILED: 500,
  /** v2.14：工作流版本不存在，无法设为生产 */
  FLOW_VERSION_NOT_FOUND: 404,
  /** v2.14：降级安装缺少二次确认 */
  CAPABILITY_DOWNGRADE_CONFIRM_REQUIRED: 422,
  /** v2.14：降级目标版本与确认版本不一致 */
  CAPABILITY_DOWNGRADE_TARGET_MISMATCH: 422,
  /** v2.14：启用中的能力包仍依赖当前版本，拒绝降级 */
  CAPABILITY_DEPENDENTS_ACTIVE: 409,
  /** v2.14：版本未变化且不满足修复条件 */
  CAPABILITY_VERSION_NOT_NEWER: 422,
  /** v2.14：诊断包生成超时 */
  DIAGNOSTICS_TIMEOUT: 503,
  /** v2.18 M4：内容包文件下载失败 */
  CONTENT_PACK_FETCH_FAILED: 502,
  /** v2.18 M4：内容包 SHA-256 与清单不一致（上游内容可能已更新） */
  CONTENT_PACK_HASH_MISMATCH: 409,
  /** v2.33：加密归档未提供密码 */
  BACKUP_PASSWORD_REQUIRED: 422,
  /** v2.33：密码错误或加密归档损坏（不区分，避免信息泄露） */
  BACKUP_PASSWORD_INVALID: 422,
  /** v2.34：增量链缺少全量基线或中间段 */
  BACKUP_CHAIN_INCOMPLETE: 422,
  /** v2.34：链 id 不一致、父指针或序号不连续 */
  BACKUP_CHAIN_MISMATCH: 422,
  /** v4.18：会话 token 预算已用尽，需提高预算或新建会话 */
  TOKEN_BUDGET_EXCEEDED: 422,
  /** v5.1：写入/删除/移动路径不在授权根内，或命中系统目录 */
  FILE_PATH_OUTSIDE_WORKSPACE: 422,
  /** v5.1：路径无法规范化（非绝对路径、UNC、链接环等） */
  FILE_PATH_INVALID: 422,
  /** v5.1：单文件超过快照内容上限且无人值守 */
  FILE_SNAPSHOT_TOO_LARGE: 422,
  /** v5.1：快照库总配额不足 */
  FILE_SNAPSHOT_QUOTA_EXCEEDED: 422,
  /** v5.1：快照库不可写 */
  FILE_SNAPSHOT_UNAVAILABLE: 503,
  /** v5.1：回滚存在冲突且未强制 */
  FILE_ROLLBACK_CONFLICT: 409,
  /** v5.1：回滚写盘失败 */
  FILE_ROLLBACK_FAILED: 500,
  /** v5.2：请求沙箱但只能降级且无人值守 */
  SANDBOX_UNAVAILABLE: 503,
  /** v5.2：任务路径越界或协议拒绝 */
  SANDBOX_DENIED: 403,
  /** v5.2：沙箱任务超时 */
  SANDBOX_TASK_TIMEOUT: 504,
  /** v5.2：非法消息、版本不匹配或宿主提前退出 */
  SANDBOX_PROTOCOL_ERROR: 500,
  /** v5.3：工作区未启用 */
  WORKSPACE_DISABLED: 409,
  /** v5.3：工作区路径非法或占用保留路径 */
  WORKSPACE_PATH_INVALID: 422,
  /** v5.3：单文件/总量/文件数超限 */
  WORKSPACE_LIMIT_EXCEEDED: 413,
  /** v5.3：工作区页面或版本不存在 */
  WORKSPACE_NOT_FOUND: 404,
  /** v5.3：expectedVersion 不一致 */
  WORKSPACE_CONFLICT: 409,
  /** v5.3：T2 动作未确认 */
  WORKSPACE_APPROVAL_REQUIRED: 409,
  /** v5.3：跨助手访问工作区 */
  WORKSPACE_CROSS_ASSISTANT: 403,
  /** v5.3：工作区 dreaming 正在运行 */
  WORKSPACE_DREAM_BUSY: 409,
  /** v5.4：对非规则记忆调用验证接口 */
  MEMORY_VERIFICATION_UNSUPPORTED: 422,
  INTERNAL_ERROR: 500,
} as const;

export type ErrorCode = keyof typeof ERROR_CODES;

export function httpStatusFor(code: ErrorCode): number {
  return ERROR_CODES[code];
}
