import { createMeetingKnowledgeGrantRepo, type DatabaseInstance } from '@wbfm/database';

/** v7.3：只导出授权元数据；调用审计不进入会议备份。 */
export function serializeMeetingKnowledgeTrack(db: DatabaseInstance): {
  files: Record<string, string>;
  counts: { grants: number };
} {
  const grants = createMeetingKnowledgeGrantRepo(db).listAll();
  return {
    files: { 'meetingKnowledgeGrants.json': JSON.stringify(grants, null, 2) },
    counts: { grants: grants.length },
  };
}
