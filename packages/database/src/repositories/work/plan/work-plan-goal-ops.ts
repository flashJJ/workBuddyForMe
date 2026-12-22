import type { ConversationGoalView, GoalStatus } from '@wbfm/shared/schemas';
import type { DatabaseInstance } from '../../../client';
import { newId, nowIso } from '../../ops/mappers';
import { mapGoal, type GoalRow } from '../work-plan-repo-types';

/** 会话目标仓储操作（从 work-plan-repo.ts 拆出守行数门禁） */
export function createWorkPlanGoalOps(db: DatabaseInstance) {
  function getGoal(id: string): ConversationGoalView | null {
    const row = db.prepare('SELECT * FROM conversation_goals WHERE id = ?').get(id) as
      | GoalRow
      | undefined;
    return row ? mapGoal(row) : null;
  }

  return {
    getGoal,
    createGoal(fields: { conversationId: string; title: string; successCriteria?: string }): ConversationGoalView {
      const id = newId();
      const ts = nowIso();
      db.prepare(
        `INSERT INTO conversation_goals(id, conversation_id, title, success_criteria, status, created_at, updated_at)
         VALUES (@id, @conversationId, @title, @criteria, 'active', @ts, @ts)`,
      ).run({
        id,
        conversationId: fields.conversationId,
        title: fields.title,
        criteria: fields.successCriteria ?? '',
        ts,
      });
      return getGoal(id)!;
    },

    listGoals(conversationId: string): ConversationGoalView[] {
      const rows = db
        .prepare(
          'SELECT * FROM conversation_goals WHERE conversation_id = ? ORDER BY created_at DESC',
        )
        .all(conversationId) as GoalRow[];
      return rows.map(mapGoal);
    },

    updateGoal(
      id: string,
      patch: { title?: string; successCriteria?: string; status?: GoalStatus },
    ): ConversationGoalView | null {
      const row = db.prepare('SELECT * FROM conversation_goals WHERE id = ?').get(id) as
        | GoalRow
        | undefined;
      if (!row) return null;
      db.prepare(
        `UPDATE conversation_goals
         SET title = @title, success_criteria = @criteria, status = @status, updated_at = @ts
         WHERE id = @id`,
      ).run({
        id,
        title: patch.title ?? row.title,
        criteria: patch.successCriteria ?? row.success_criteria,
        status: patch.status ?? row.status,
        ts: nowIso(),
      });
      return getGoal(id);
    },

    deleteGoal(id: string): boolean {
      return db.prepare('DELETE FROM conversation_goals WHERE id = ?').run(id).changes > 0;
    },
  };
}
