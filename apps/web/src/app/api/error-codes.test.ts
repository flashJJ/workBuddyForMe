import { describe, expect, it } from 'vitest';
import { ApiError, ERROR_CODES, type ErrorCode } from '@wbfm/shared/errors';
import { toErrorResponse } from '@/lib/server/api-response';

/** 领域错误码 → HTTP 状态映射全量断言（新增错误码必须在此登记） */
describe('API 错误码一致性（TR-33.1）', () => {
  it('领域错误码 → HTTP 状态映射全量断言', async () => {
    const expectations: Array<[ErrorCode, number]> = [
      ['VALIDATION_ERROR', 422],
      ['UNAUTHORIZED', 401],
      ['FORBIDDEN', 403],
      ['NOT_FOUND', 404],
      ['CONFLICT', 409],
      ['STORY_REVIEW_SOURCE_INVALID', 409],
      ['PROVIDER_ERROR', 502],
      ['PROVIDER_TIMEOUT', 504],
      ['SERVICE_UNAVAILABLE', 503],
      ['SKILL_VERSION_MISSING', 409],
      ['SKILL_VERSION_ACTIVE', 409],
      ['SKILL_VERSION_LAST', 409],
      ['SKILL_VERSION_DELETE_FAILED', 500],
      ['AUDIT_ARCHIVE_TOO_LARGE', 422],
      ['SECRET_ROTATION_UNAVAILABLE', 503],
      ['SECRET_ROTATION_FAILED', 500],
      ['SKILL_ROLLBACK_FAILED', 500],
      ['FLOW_VERSION_NOT_FOUND', 404],
      ['CAPABILITY_DOWNGRADE_CONFIRM_REQUIRED', 422],
      ['CAPABILITY_DOWNGRADE_TARGET_MISMATCH', 422],
      ['CAPABILITY_DEPENDENTS_ACTIVE', 409],
      ['CAPABILITY_VERSION_NOT_NEWER', 422],
      ['DIAGNOSTICS_TIMEOUT', 503],
      ['CONTENT_PACK_FETCH_FAILED', 502],
      ['CONTENT_PACK_HASH_MISMATCH', 409],
      ['BACKUP_PASSWORD_REQUIRED', 422],
      ['BACKUP_PASSWORD_INVALID', 422],
      ['BACKUP_CHAIN_INCOMPLETE', 422],
      ['BACKUP_CHAIN_MISMATCH', 422],
      ['TOKEN_BUDGET_EXCEEDED', 422],
      ['EMBEDDING_NOT_CONFIGURED', 422],
      ['UNSUPPORTED_PROVIDER', 501],
      ['NOT_IMPLEMENTED', 501],
      ['FILE_PATH_OUTSIDE_WORKSPACE', 422],
      ['FILE_PATH_INVALID', 422],
      ['FILE_SNAPSHOT_TOO_LARGE', 422],
      ['FILE_SNAPSHOT_QUOTA_EXCEEDED', 422],
      ['FILE_SNAPSHOT_UNAVAILABLE', 503],
      ['FILE_ROLLBACK_CONFLICT', 409],
      ['FILE_ROLLBACK_FAILED', 500],
      ['SANDBOX_UNAVAILABLE', 503],
      ['SANDBOX_DENIED', 403],
      ['SANDBOX_TASK_TIMEOUT', 504],
      ['SANDBOX_PROTOCOL_ERROR', 500],
      ['WORKSPACE_DISABLED', 409],
      ['WORKSPACE_PATH_INVALID', 422],
      ['WORKSPACE_LIMIT_EXCEEDED', 413],
      ['WORKSPACE_NOT_FOUND', 404],
      ['WORKSPACE_CONFLICT', 409],
      ['WORKSPACE_APPROVAL_REQUIRED', 409],
      ['WORKSPACE_CROSS_ASSISTANT', 403],
      ['WORKSPACE_DREAM_BUSY', 409],
      ['MEMORY_VERIFICATION_UNSUPPORTED', 422],
      ['INTERNAL_ERROR', 500],
    ];
    expect(Object.keys(ERROR_CODES)).toHaveLength(expectations.length);

    for (const [code, status] of expectations) {
      const response = toErrorResponse(new ApiError(code, `示例错误：${code}`));
      expect(response.status).toBe(status);
      const payload = await response.json();
      expect(payload.success).toBe(false);
      expect(payload.error.code).toBe(code);
    }
  });
});
