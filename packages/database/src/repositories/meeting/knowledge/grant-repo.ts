import type { MeetingKnowledgeGrant } from '@wbfm/shared/types';
import type { DatabaseInstance } from '../../../client';
import { nowIso } from '../../ops/mappers';

interface GrantRow {
  meeting_id: string;
  knowledge_base_id: string | null;
  enabled: number;
  grant_version: number;
  updated_at: string;
}

function map(row: GrantRow | undefined): MeetingKnowledgeGrant {
  // fail-closed：旧备份/异常缺失记录一律无权限、版本 0。
  if (!row) return { enabled: false, knowledgeBaseId: null, grantVersion: 0 };
  return {
    enabled: row.enabled === 1 && Boolean(row.knowledge_base_id),
    knowledgeBaseId: row.knowledge_base_id,
    grantVersion: row.grant_version,
    updatedAt: row.updated_at,
  };
}

export interface MeetingKnowledgeGrantRecord extends MeetingKnowledgeGrant {
  meetingId: string;
}

export function createMeetingKnowledgeGrantRepo(db: DatabaseInstance) {
  const getStmt = db.prepare(`SELECT * FROM meeting_capability_grants WHERE meeting_id = ?`);
  return {
    get(meetingId: string): MeetingKnowledgeGrant {
      return map(getStmt.get(meetingId) as GrantRow | undefined);
    },
    listAll(): MeetingKnowledgeGrantRecord[] {
      const rows = db.prepare(`SELECT * FROM meeting_capability_grants ORDER BY meeting_id`).all() as GrantRow[];
      return rows.map((row) => ({ meetingId: row.meeting_id, ...map(row) }));
    },
    ensure(meetingId: string, grant: MeetingKnowledgeGrant): void {
      db.prepare(
        `INSERT OR IGNORE INTO meeting_capability_grants
           (meeting_id,knowledge_base_id,enabled,grant_version,updated_at)
         VALUES (?,?,?,?,?)`,
      ).run(meetingId, grant.knowledgeBaseId, grant.enabled ? 1 : 0,
        grant.grantVersion, grant.updatedAt ?? nowIso());
    },
    /** 版本不匹配返回 null；相同目标值幂等，不递增版本。 */
    update(meetingId: string, patch: {
      enabled: boolean; knowledgeBaseId: string | null; expectedVersion: number;
    }): { grant: MeetingKnowledgeGrant; changed: boolean } | null {
      const current = this.get(meetingId);
      if (current.grantVersion !== patch.expectedVersion) return null;
      const same = current.enabled === patch.enabled
        && current.knowledgeBaseId === patch.knowledgeBaseId;
      if (same) return { grant: current, changed: false };
      const nextVersion = current.grantVersion + 1;
      const updatedAt = nowIso();
      db.prepare(
        `INSERT INTO meeting_capability_grants
           (meeting_id,knowledge_base_id,enabled,grant_version,updated_at)
         VALUES (@meetingId,@knowledgeBaseId,@enabled,@version,@updatedAt)
         ON CONFLICT(meeting_id) DO UPDATE SET
           knowledge_base_id=excluded.knowledge_base_id, enabled=excluded.enabled,
           grant_version=excluded.grant_version, updated_at=excluded.updated_at
         WHERE meeting_capability_grants.grant_version=@expectedVersion`,
      ).run({ meetingId, knowledgeBaseId: patch.knowledgeBaseId,
        enabled: patch.enabled ? 1 : 0, version: nextVersion,
        expectedVersion: patch.expectedVersion, updatedAt });
      const grant = this.get(meetingId);
      return grant.grantVersion === nextVersion ? { grant, changed: true } : null;
    },
    upsertRestored(record: MeetingKnowledgeGrantRecord): void {
      db.prepare(
        `INSERT INTO meeting_capability_grants
           (meeting_id,knowledge_base_id,enabled,grant_version,updated_at)
         VALUES (@meetingId,@knowledgeBaseId,@enabled,@grantVersion,@updatedAt)
         ON CONFLICT(meeting_id) DO UPDATE SET
           knowledge_base_id=excluded.knowledge_base_id, enabled=excluded.enabled,
           grant_version=excluded.grant_version, updated_at=excluded.updated_at
         WHERE excluded.grant_version >= meeting_capability_grants.grant_version`,
      ).run({
        meetingId: record.meetingId, knowledgeBaseId: record.knowledgeBaseId,
        enabled: record.enabled ? 1 : 0, grantVersion: record.grantVersion,
        updatedAt: record.updatedAt ?? nowIso(),
      });
    },
  };
}

export type MeetingKnowledgeGrantRepo = ReturnType<typeof createMeetingKnowledgeGrantRepo>;
