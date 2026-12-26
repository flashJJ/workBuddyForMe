import type { Project, ProjectSummary } from '@wbfm/shared/types';
import { parseJsonArray } from './common';

export interface ProjectRow {
  id: string;
  name: string;
  emoji: string | null;
  color: string | null;
  description: string;
  instructions: string;
  default_assistant_id: string | null;
  knowledge_base_ids: string;
  working_directory: string | null;
  pinned: number;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ProjectSummaryRow extends ProjectRow {
  conversation_count: number;
  last_message_at: string | null;
}

export function mapProject(row: ProjectRow): Project {
  return {
    id: row.id,
    name: row.name,
    emoji: row.emoji,
    color: row.color,
    description: row.description,
    instructions: row.instructions,
    defaultAssistantId: row.default_assistant_id,
    knowledgeBaseIds: parseJsonArray<string>(row.knowledge_base_ids ?? '[]'),
    workingDirectory: row.working_directory ?? null,
    pinned: row.pinned === 1,
    archivedAt: row.archived_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapProjectSummary(row: ProjectSummaryRow): ProjectSummary {
  return {
    ...mapProject(row),
    conversationCount: row.conversation_count ?? 0,
    lastMessageAt: row.last_message_at ?? null,
  };
}
