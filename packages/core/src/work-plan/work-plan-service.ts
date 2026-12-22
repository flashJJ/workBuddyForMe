import {
  createConversationRepository,
  createTaskCheckpointRepository,
  createWorkPlanRepository,
} from '@wbfm/database';
import { ApiError } from '@wbfm/shared/errors';
import type { TaskCheckpoint, ToolTraceEntry } from '@wbfm/shared/types';
import { buildTaskCheckpointSnapshot } from './task-checkpoint';
import type {
  ConversationGoalView,
  GoalCreateInput,
  GoalUpdateInput,
  WorkPlanCreateInput,
  WorkPlanReviewInput,
  WorkPlanStepUpdateInput,
  WorkPlanUpdateInput,
  WorkPlanView,
} from '@wbfm/shared/schemas';
import type { ServiceDeps } from '../services/base/deps';
import {
  assertReviewAction,
  assertStepIdsBelongToPlan,
  assertStepTransition,
  isPlanEditable,
  isPlanFinished,
  resolveCreatedPlanStatus,
  selectActiveContext,
  stepsAllTerminal,
} from './work-plan-helpers';

/**
 * v2.8 会话目标 / 计划 / 待办服务。
 *
 * 规则：
 * - Todo 是 kind='todo' 的 Plan（自动 approved），不建平行状态机；
 * - 计划评审 draft → pending_review → approved/rejected；rejected 可改写后重新提交；
 * - 步骤状态只前进：pending → running → done/skipped/blocked；
 * - 服务只落库与校验，不下发工具、不自动执行。
 */

export interface TodoInput {
  title: string;
  status?: 'pending' | 'running' | 'done' | 'skipped' | 'blocked';
}

export interface WorkPlanServiceHooks {
  /** v2.8：计划变化回调（容器接 WorkSignalHub；测试可省略） */
  onChange?: (plan: WorkPlanView) => void;
}

export function createWorkPlanService(deps: ServiceDeps, hooks: WorkPlanServiceHooks = {}) {
  const repo = createWorkPlanRepository(deps.db);
  const conversations = createConversationRepository(deps.db);
  const checkpoints = createTaskCheckpointRepository(deps.db);
  const emit = (plan: WorkPlanView): WorkPlanView => {
    hooks.onChange?.(plan);
    return plan;
  };

  const requireConversation = (conversationId: string): void => {
    if (!conversations.findById(conversationId)) {
      throw ApiError.notFound('会话', conversationId);
    }
  };

  const requirePlan = (id: string): WorkPlanView => {
    const plan = repo.getPlan(id);
    if (!plan) throw ApiError.notFound('计划', id);
    return plan;
  };

  const readActiveContext = (conversationId: string) => selectActiveContext(repo, conversationId);

  return {
    /* ---------------- goals ---------------- */

    listGoals(conversationId: string): ConversationGoalView[] {
      requireConversation(conversationId);
      return repo.listGoals(conversationId);
    },

    createGoal(input: GoalCreateInput): ConversationGoalView {
      requireConversation(input.conversationId);
      return repo.createGoal(input);
    },

    updateGoal(id: string, patch: GoalUpdateInput): ConversationGoalView {
      if (!repo.getGoal(id)) throw ApiError.notFound('目标', id);
      return repo.updateGoal(id, patch)!;
    },

    deleteGoal(id: string): void {
      if (!repo.deleteGoal(id)) throw ApiError.notFound('目标', id);
    },

    /* ---------------- plans ---------------- */

    listPlans(conversationId?: string): WorkPlanView[] {
      if (conversationId) requireConversation(conversationId);
      return repo.listPlans(conversationId);
    },

    getPlan(id: string): WorkPlanView {
      return requirePlan(id);
    },

    createPlan(input: WorkPlanCreateInput): WorkPlanView {
      requireConversation(input.conversationId);
      if (input.goalId && !repo.getGoal(input.goalId)) {
        throw ApiError.notFound('目标', input.goalId);
      }
      const kind = input.kind ?? 'plan';
      const origin = input.origin ?? 'user';
      const status = resolveCreatedPlanStatus(kind, origin);
      return emit(
        repo.createPlan({
          conversationId: input.conversationId,
          goalId: input.goalId ?? null,
          kind,
          title: input.title,
          status,
          origin,
          steps: input.steps,
        }),
      );
    },

    updatePlan(id: string, patch: WorkPlanUpdateInput): WorkPlanView {
      const plan = requirePlan(id);
      if (!isPlanEditable(plan.status)) {
        throw ApiError.validation('只有草稿/待评审/已驳回的计划可以改写');
      }
      if (patch.steps) {
        assertStepIdsBelongToPlan(plan, patch.steps);
        const updated = repo.replaceSteps(id, patch.steps);
        if (patch.title) return emit(repo.updatePlan(id, { title: patch.title })!);
        return emit(updated!);
      }
      return emit(repo.updatePlan(id, { title: patch.title })!);
    },

    reviewPlan(id: string, input: WorkPlanReviewInput): WorkPlanView {
      const plan = requirePlan(id);
      assertReviewAction(plan, input.action);
      if (input.action === 'submit') {
        return emit(repo.updatePlan(id, { status: 'pending_review' })!);
      }
      if (input.action === 'approve') {
        return emit(
          repo.updatePlan(id, {
            status: 'approved',
            approvedAt: new Date().toISOString(),
          })!,
        );
      }
      return emit(repo.updatePlan(id, { status: 'rejected' })!);
    },

    updateStep(planId: string, stepId: string, patch: WorkPlanStepUpdateInput): WorkPlanView {
      const plan = requirePlan(planId);
      if (isPlanFinished(plan.status)) {
        throw ApiError.validation('计划已结束，不能更新步骤');
      }
      const step = plan.steps.find((item) => item.id === stepId);
      if (!step) throw ApiError.notFound('计划步骤', stepId);
      assertStepTransition(step.status, patch.status);
      repo.updateStep(planId, stepId, patch);
      const updated = requirePlan(planId);
      if (
        (updated.status === 'approved' || updated.status === 'running') &&
        stepsAllTerminal(updated.steps)
      ) {
        return emit(repo.updatePlan(planId, { status: 'done' })!);
      }
      return emit(updated);
    },

    deletePlan(id: string): void {
      if (!repo.deletePlan(id)) throw ApiError.notFound('计划', id);
    },

    /* ---------------- todo（模型工具） ---------------- */

    /** 原子替换会话当前 Todo 清单；返回替换后的计划 */
    writeTodos(conversationId: string, todos: TodoInput[]): WorkPlanView {
      requireConversation(conversationId);
      if (todos.length === 0) throw ApiError.validation('待办清单不能为空');
      const existing = repo.findActiveTodo(conversationId);
      if (existing) {
        const updated = repo.replaceSteps(
          existing.id,
          todos.map((item) => ({ title: item.title, status: item.status })),
        )!;
        if (existing.status !== 'approved' && existing.status !== 'running') {
          return emit(repo.updatePlan(existing.id, { status: 'approved' })!);
        }
        return emit(updated);
      }
      return emit(
        repo.createPlan({
          conversationId,
          kind: 'todo',
          title: '待办',
          status: 'approved',
          origin: 'model',
          steps: todos,
        }),
      );
    },

    /** 对话装配用：当前目标 + 最近计划 + 活跃 Todo */
    activeContext(conversationId: string): {
      goal: ConversationGoalView | null;
      plan: WorkPlanView | null;
      todo: WorkPlanView | null;
    } {
      return readActiveContext(conversationId);
    },

    /* ---------------- 工作记忆检查点（v2.26 P1） ---------------- */

    /** 保存/刷新任务检查点；无进行中的工作则归档旧检查点并返回 null */
    saveCheckpoint(
      conversationId: string,
      options: { lastTrace?: readonly ToolTraceEntry[]; now?: number } = {},
    ): TaskCheckpoint | null {
      requireConversation(conversationId);
      checkpoints.expireDue();
      const snapshot = buildTaskCheckpointSnapshot(readActiveContext(conversationId), options);
      if (!snapshot) {
        checkpoints.finish(conversationId, 'done');
        return null;
      }
      return checkpoints.save({ conversationId, ...snapshot });
    },

    /** 读取未过期检查点（先惰性归档到期行） */
    activeCheckpoint(conversationId: string): TaskCheckpoint | null {
      checkpoints.expireDue();
      return checkpoints.findActive(conversationId);
    },

    finishCheckpoint(conversationId: string, status: 'done' | 'archived' = 'done'): boolean {
      return checkpoints.finish(conversationId, status);
    },

    /* ---------------- 完成回投幂等 ---------------- */

    claimCompletion(runId: string, kind: string, status: string): boolean {
      return repo.claimCompletion(runId, kind, status);
    },
  };
}

export type WorkPlanService = ReturnType<typeof createWorkPlanService>;
