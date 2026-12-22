import { ApiError } from '@wbfm/shared/errors';
import type {
  ConversationGoalView,
  WorkPlanCreateInput,
  WorkPlanReviewInput,
  WorkPlanStatus,
  WorkPlanStepUpdateInput,
  WorkPlanView,
} from '@wbfm/shared/schemas';

export const EDITABLE: WorkPlanStatus[] = ['draft', 'pending_review', 'rejected'];
export const STEP_TERMINAL = new Set(['done', 'skipped', 'blocked']);

const STEP_RANK = { pending: 0, running: 1, done: 2, skipped: 2, blocked: 2 } as const;

export function assertStepTransition(
  from: WorkPlanStepUpdateInput['status'],
  to: WorkPlanStepUpdateInput['status'],
): void {
  if (!from || !to || from === to) return;
  if (STEP_TERMINAL.has(from) || STEP_RANK[to] < STEP_RANK[from]) {
    throw ApiError.validation('步骤状态只能前进，不能回退');
  }
}

export function isPlanEditable(status: WorkPlanStatus): boolean {
  return EDITABLE.includes(status);
}

export function isPlanFinished(status: WorkPlanStatus): boolean {
  return status === 'done' || status === 'abandoned';
}

/** Todo 即轻量已批准清单；模型提出的正式计划进入待评审 */
export function resolveCreatedPlanStatus(
  kind: WorkPlanCreateInput['kind'],
  origin: WorkPlanCreateInput['origin'],
): WorkPlanStatus {
  return kind === 'todo' ? 'approved' : origin === 'model' ? 'pending_review' : 'draft';
}

export function assertStepIdsBelongToPlan(
  plan: WorkPlanView,
  steps: ReadonlyArray<{ id?: string }>,
): void {
  for (const step of steps) {
    if (step.id && !plan.steps.some((existing) => existing.id === step.id)) {
      throw ApiError.validation('步骤不属于当前计划');
    }
  }
}

export function stepsAllTerminal(steps: WorkPlanView['steps']): boolean {
  return steps.length > 0 && steps.every((item) => STEP_TERMINAL.has(item.status));
}

/** 评审动作前置校验：submit 只允许草稿/已驳回，approve 只允许待评审，驳回拒绝已结束计划 */
export function assertReviewAction(
  plan: WorkPlanView,
  action: WorkPlanReviewInput['action'],
): void {
  if (action === 'submit') {
    if (plan.status !== 'draft' && plan.status !== 'rejected') {
      throw ApiError.validation('只有草稿/已驳回计划可以提交评审');
    }
    return;
  }
  if (action === 'approve') {
    if (plan.status !== 'pending_review') {
      throw ApiError.validation('只有待评审计划可以批准');
    }
    return;
  }
  if (plan.status === 'done' || plan.status === 'abandoned') {
    throw ApiError.validation('计划已结束，无法驳回');
  }
}

export interface ActivePlanRepo {
  listGoals(conversationId: string): ConversationGoalView[];
  listPlans(conversationId?: string): WorkPlanView[];
  findActiveTodo(conversationId: string): WorkPlanView | null;
}

/** 当前目标 + 最近计划 + 活跃 Todo（对话装配与检查点共用） */
export function selectActiveContext(
  repo: ActivePlanRepo,
  conversationId: string,
): {
  goal: ConversationGoalView | null;
  plan: WorkPlanView | null;
  todo: WorkPlanView | null;
} {
  const goals = repo.listGoals(conversationId);
  const goal = goals.find((item) => item.status === 'active') ?? null;
  const plans = repo.listPlans(conversationId).filter((item) => item.kind === 'plan');
  const plan =
    plans.find(
      (item) =>
        item.status === 'approved' ||
        item.status === 'running' ||
        item.status === 'pending_review' ||
        item.status === 'draft',
    ) ?? null;
  const todo = repo.findActiveTodo(conversationId);
  return { goal, plan, todo };
}
