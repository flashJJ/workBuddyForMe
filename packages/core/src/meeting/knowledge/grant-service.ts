import { createKnowledgeRepository, createMeetingKnowledgeGrantRepo } from '@wbfm/database';
import { ApiError } from '@wbfm/shared/errors';
import { auditCritical } from '../../governance';
import type { MeetingKnowledgeGrant } from '@wbfm/shared/types';
import type { MeetingKnowledgeGrantUpdateInput } from '@wbfm/shared/schemas';
import type { MeetingServiceDeps } from '../meeting-types';

/** 会议级单库授权；不读取成员助手的 knowledgeBaseIds。 */
export function createMeetingKnowledgeService(
  deps: MeetingServiceDeps,
  requireActiveMeeting: (meetingId: string) => void,
) {
  const grants = createMeetingKnowledgeGrantRepo(deps.db);
  const knowledgeBases = createKnowledgeRepository(deps.db);
  return {
    get(meetingId: string): MeetingKnowledgeGrant {
      return grants.get(meetingId);
    },
    update(meetingId: string, input: MeetingKnowledgeGrantUpdateInput): MeetingKnowledgeGrant {
      requireActiveMeeting(meetingId);
      const current = grants.get(meetingId);
      if (current.grantVersion !== input.expectedVersion) {
        throw ApiError.conflict('知识授权已被其他操作更新，请刷新后重试');
      }
      if (input.enabled) {
        const id = input.knowledgeBaseId;
        if (!id || !knowledgeBases.findById(id)) throw ApiError.validation('所选知识库不存在');
      }
      if (input.enabled && input.knowledgeBaseId === current.knowledgeBaseId
        && current.enabled) return current;
      const outcome = input.enabled ? 'enabled' : 'revoked';
      if (!auditCritical(deps.audit, {
        kind: 'meeting_capability_updated', actor: 'user', tool: 'knowledge_search',
        decision: input.enabled ? 'allow' : 'deny',
        reasonCode: `MEETING_KNOWLEDGE_${outcome.toUpperCase()}`,
        conversationId: meetingId,
        outcome: `grantVersion:${current.grantVersion}->${current.grantVersion + 1}`,
      })) throw ApiError.validation('审计不可用，知识授权未变更');
      const result = grants.update(meetingId, {
        enabled: input.enabled,
        // 撤销保留上次选择用于展示；enabled=false 时执行层一律拒绝。
        knowledgeBaseId: input.knowledgeBaseId ?? current.knowledgeBaseId,
        expectedVersion: input.expectedVersion,
      });
      if (!result) throw ApiError.conflict('知识授权版本冲突，请刷新后重试');
      return result.grant;
    },
  };
}
