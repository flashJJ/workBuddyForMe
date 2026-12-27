/**
 * v7.40：projects.json 恢复（conversations 轨可选负载）。
 * 先于会话写入：会话 project_id 外键依赖 projects 行；旧档缺文件按空数组。
 * 非法条目跳过不阻断整档恢复；已存在项目按本机版本保留（INSERT OR IGNORE）。
 * v7.42：不恢复 workingDirectory（即使旧/未来备份带该字段也忽略，恢复项目默认未绑定）。
 */
import type { DatabaseInstance } from '@wbfm/database';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function nullableText(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

export function restoreProjects(
  db: DatabaseInstance,
  buf: Buffer,
): { imported: number; skipped: number } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(buf.toString('utf-8'));
  } catch {
    return { imported: 0, skipped: 0 };
  }
  if (!Array.isArray(parsed)) return { imported: 0, skipped: 0 };

  const insert = db.prepare(
    `INSERT OR IGNORE INTO projects
       (id, name, emoji, color, description, instructions, default_assistant_id,
        knowledge_base_ids, pinned, archived_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  // v7.55：恢复归一——只保留目标库现存知识库/助手，避免恢复出悬空引用（工作目录仍不恢复）
  const existingKbIds = new Set(
    (db.prepare('SELECT id FROM knowledge_bases').all() as Array<{ id: string }>).map((r) => r.id),
  );
  const existingAssistantIds = new Set(
    (db.prepare('SELECT id FROM assistants').all() as Array<{ id: string }>).map((r) => r.id),
  );
  let imported = 0;
  let skipped = 0;
  for (const raw of parsed) {
    if (!isRecord(raw)) {
      skipped++;
      continue;
    }
    const id = text(raw.id);
    const name = text(raw.name).trim();
    if (!id || !name) {
      skipped++;
      continue;
    }
    const ts = new Date().toISOString();
    const rawKbIds = Array.isArray(raw.knowledgeBaseIds)
      ? raw.knowledgeBaseIds.filter((item): item is string => typeof item === 'string')
      : [];
    const kbIds = [...new Set(rawKbIds)].filter((kbId) => existingKbIds.has(kbId));
    const requestedDefault = nullableText(raw.defaultAssistantId);
    const defaultAssistantId =
      requestedDefault && existingAssistantIds.has(requestedDefault) ? requestedDefault : null;
    const result = insert.run(
      id,
      name,
      nullableText(raw.emoji),
      nullableText(raw.color),
      text(raw.description),
      text(raw.instructions),
      defaultAssistantId,
      JSON.stringify(kbIds),
      raw.pinned === true ? 1 : 0,
      nullableText(raw.archivedAt),
      text(raw.createdAt, ts),
      text(raw.updatedAt, ts),
    );
    if (result.changes > 0) imported++;
    else skipped++;
  }
  return { imported, skipped };
}
