import { ApiError } from '@wbfm/shared/errors';
import type { MeetingCreateInput } from '@wbfm/shared/schemas';
import type { MeetingServiceDeps } from '../meeting-types';

/** 会议成员/知识库/模型预检（从 meeting-service.ts 拆出守行数门禁） */
export function assertMeetingMembers(
  input: MeetingCreateInput,
  deps: MeetingServiceDeps,
  knowledgeBases: { findById(id: string): unknown },
): void {
  const seen = new Set<string>();
  for (const memberId of input.memberIds) {
    if (seen.has(memberId)) throw new ApiError('VALIDATION_ERROR', '成员不能重复');
    seen.add(memberId);
    const name = deps.getMemberName(memberId);
    if (!name) throw new ApiError('VALIDATION_ERROR', `成员不存在或已删除：${memberId}`);
  }
  if (input.knowledgeEnabled === true
    && (!input.knowledgeBaseId || !knowledgeBases.findById(input.knowledgeBaseId))) {
    throw ApiError.validation('所选知识库不存在');
  }
  // 会议共用模型必须可解析（成员未配模型时跟随系统默认，此处统一预检快速失败）
  deps.resolveTarget(input.modelId ?? null);
}
