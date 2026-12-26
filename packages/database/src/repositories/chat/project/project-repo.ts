import type { DatabaseInstance } from '../../../client';
import type { Project, ProjectSummary } from '@wbfm/shared/types';
import {
  newId,
  nowIso,
  mapProject,
  mapProjectSummary,
  type ProjectRow,
  type ProjectSummaryRow,
} from '../../ops/mappers';

export interface ProjectCreateFields {
  id?: string;
  name: string;
  emoji?: string | null;
  color?: string | null;
  description?: string;
  instructions?: string;
  defaultAssistantId?: string | null;
  knowledgeBaseIds?: string[];
  workingDirectory?: string | null;
  pinned?: boolean;
  archivedAt?: string | null;
}

export type ProjectUpdateFields = Partial<Omit<ProjectCreateFields, 'id'>>;

function sortProjects(items: ProjectSummary[]): ProjectSummary[] {
  return items.sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    if (a.lastMessageAt !== b.lastMessageAt) {
      if (!a.lastMessageAt) return 1;
      if (!b.lastMessageAt) return -1;
      return b.lastMessageAt.localeCompare(a.lastMessageAt);
    }
    const created = b.createdAt.localeCompare(a.createdAt);
    return created !== 0 ? created : b.id.localeCompare(a.id);
  });
}

const SUMMARY_SELECT = `
  SELECT p.*,
    (SELECT COUNT(*) FROM conversations c
      WHERE c.project_id = p.id AND c.kind = 'work' AND c.archived_at IS NULL) AS conversation_count,
    (SELECT MAX(c.last_message_at) FROM conversations c
      WHERE c.project_id = p.id AND c.kind = 'work' AND c.archived_at IS NULL) AS last_message_at
  FROM projects p`;

export function createProjectRepository(db: DatabaseInstance) {
  return {
    create(fields: ProjectCreateFields): Project {
      const id = fields.id ?? newId();
      const ts = nowIso();
      db.prepare(
        `INSERT INTO projects
           (id, name, emoji, color, description, instructions, default_assistant_id,
            knowledge_base_ids, working_directory, pinned, archived_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        fields.name,
        fields.emoji ?? null,
        fields.color ?? null,
        fields.description ?? '',
        fields.instructions ?? '',
        fields.defaultAssistantId ?? null,
        JSON.stringify(fields.knowledgeBaseIds ?? []),
        fields.workingDirectory ?? null,
        fields.pinned ? 1 : 0,
        fields.archivedAt ?? null,
        ts,
        ts,
      );
      return this.findById(id)!;
    },

    findById(id: string): Project | null {
      const row = db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as
        | ProjectRow
        | undefined;
      return row ? mapProject(row) : null;
    },

    /** v7.40：备份导出用，全量读取（含归档项目） */
    listAll(): Project[] {
      const rows = db
        .prepare(`SELECT * FROM projects ORDER BY created_at ASC, id ASC`)
        .all() as ProjectRow[];
      return rows.map(mapProject);
    },

    listWithStats(options: { includeArchived?: boolean } = {}): ProjectSummary[] {
      const rows = db
        .prepare(`${SUMMARY_SELECT} WHERE (? = 1 OR p.archived_at IS NULL)`)
        .all(options.includeArchived ? 1 : 0) as ProjectSummaryRow[];
      return sortProjects(rows.map(mapProjectSummary));
    },

    update(id: string, fields: ProjectUpdateFields): Project | null {
      const sets: string[] = [];
      const params: Record<string, unknown> = { id, updated_at: nowIso() };
      const set = (column: string, value: unknown) => {
        sets.push(`${column} = @${column}`);
        params[column] = value;
      };
      if (fields.name !== undefined) set('name', fields.name);
      if (fields.emoji !== undefined) set('emoji', fields.emoji);
      if (fields.color !== undefined) set('color', fields.color);
      if (fields.description !== undefined) set('description', fields.description);
      if (fields.instructions !== undefined) set('instructions', fields.instructions);
      if (fields.defaultAssistantId !== undefined) {
        set('default_assistant_id', fields.defaultAssistantId);
      }
      if (fields.knowledgeBaseIds !== undefined) {
        set('knowledge_base_ids', JSON.stringify(fields.knowledgeBaseIds));
      }
      if (fields.workingDirectory !== undefined) {
        set('working_directory', fields.workingDirectory);
      }
      if (fields.pinned !== undefined) set('pinned', fields.pinned ? 1 : 0);
      if (fields.archivedAt !== undefined) set('archived_at', fields.archivedAt);
      if (sets.length === 0) return this.findById(id);
      db.prepare(
        `UPDATE projects SET ${sets.join(', ')}, updated_at = @updated_at WHERE id = @id`,
      ).run(params);
      return this.findById(id);
    },

    /** 删除项目：先解绑会话（project_id=NULL），绝不删除会话 / 消息 */
    remove(id: string): { deleted: boolean; unbound: number } {
      return db.transaction(() => {
        const unbound = db
          .prepare('UPDATE conversations SET project_id = NULL WHERE project_id = ?')
          .run(id).changes;
        const deleted = db.prepare('DELETE FROM projects WHERE id = ?').run(id).changes > 0;
        return { deleted, unbound };
      })();
    },
  };
}

export type ProjectRepository = ReturnType<typeof createProjectRepository>;
