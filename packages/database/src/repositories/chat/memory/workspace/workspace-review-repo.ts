import type { MemoryWorkspaceReview } from '@wbfm/shared/types';
import type { DatabaseInstance } from '../../../../client';
import { nowIso } from '../../../ops/mappers';
import { mapWorkspaceReview, type WorkspaceReviewRow } from './workspace-mapper';
import type { WorkspaceReviewInput } from './workspace-types';

/** v5.3 工作区复核队列：T1 低置信度与 T2 动作等待用户/到期处理。 */
export function createMemoryWorkspaceReviewRepository(db: DatabaseInstance) {
  function createReview(input: WorkspaceReviewInput): MemoryWorkspaceReview {
    const result = db
      .prepare(
        `INSERT INTO memory_workspace_reviews
           (assistant_id, action, path, payload_json, status, created_at, expires_at)
         VALUES (@assistantId, @action, @path, @payload, 'pending', @ts, @expiresAt)`,
      )
      .run({
        assistantId: input.assistantId,
        action: input.action,
        path: input.path,
        payload: JSON.stringify(input.payload),
        ts: nowIso(),
        expiresAt: input.expiresAt,
      });
    return findReview(String(result.lastInsertRowid))!;
  }

  function listPendingReviews(assistantId: string): MemoryWorkspaceReview[] {
    const rows = db
      .prepare(
        `SELECT * FROM memory_workspace_reviews
         WHERE assistant_id = ? AND status = 'pending' ORDER BY created_at ASC`,
      )
      .all(assistantId) as WorkspaceReviewRow[];
    return rows.map(mapWorkspaceReview);
  }

  function findReview(id: string): MemoryWorkspaceReview | null {
    const row = db
      .prepare(`SELECT * FROM memory_workspace_reviews WHERE id = ?`)
      .get(Number(id)) as WorkspaceReviewRow | undefined;
    return row ? mapWorkspaceReview(row) : null;
  }

  function resolveReview(
    id: string,
    status: 'approved' | 'rejected' | 'expired',
    actor: string,
  ): void {
    db.prepare(
      `UPDATE memory_workspace_reviews
       SET status = ?, resolved_at = ?, resolved_by = ?
       WHERE id = ? AND status = 'pending'`,
    ).run(status, nowIso(), actor, Number(id));
  }

  return { createReview, listPendingReviews, findReview, resolveReview };
}

export type MemoryWorkspaceReviewRepository = ReturnType<
  typeof createMemoryWorkspaceReviewRepository
>;
