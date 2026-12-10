import { z } from 'zod';
import { createMeetingKnowledgeGrantRepo } from '@wbfm/database';
import type { DatabaseInstance } from '@wbfm/database';

const grantSchema = z.object({
  meetingId: z.string().min(1),
  enabled: z.boolean(),
  knowledgeBaseId: z.string().min(1).nullable().optional(),
  grantVersion: z.number().int().min(0),
  updatedAt: z.string().optional(),
}).strict();

/** 旧档没有该文件时不调用本函数，避免用空快照撤销目标库授权。 */
export function restoreMeetingKnowledgeGrants(
  db: DatabaseInstance,
  rawRows: unknown[],
): { imported: number; skipped: number } {
  const repo = createMeetingKnowledgeGrantRepo(db);
  const meetingExists = db.prepare(`SELECT 1 FROM meetings WHERE id=?`);
  let imported = 0;
  let skipped = 0;
  for (const raw of rawRows) {
    const parsed = grantSchema.safeParse(raw);
    if (!parsed.success || !meetingExists.get(parsed.data.meetingId)) {
      skipped += 1;
      continue;
    }
    const d = parsed.data;
    if (d.enabled && !d.knowledgeBaseId) {
      skipped += 1;
      continue;
    }
    try {
      repo.upsertRestored({
        meetingId: d.meetingId,
        enabled: d.enabled,
        knowledgeBaseId: d.knowledgeBaseId ?? null,
        grantVersion: d.grantVersion,
        updatedAt: d.updatedAt,
      });
      imported += 1;
    } catch {
      skipped += 1;
    }
  }
  return { imported, skipped };
}
