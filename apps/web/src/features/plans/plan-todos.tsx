'use client';

import type { WorkPlanStatus, WorkPlanView } from '@wbfm/shared/schemas';
import { Badge } from '@/components/ui/badge';
import { useI18n } from '@/lib/i18n/use-i18n';

const STATUS_VARIANT: Record<WorkPlanStatus, 'outline' | 'info' | 'success' | 'warning' | 'danger'> = {
  draft: 'outline',
  pending_review: 'warning',
  approved: 'info',
  running: 'info',
  done: 'success',
  rejected: 'danger',
  abandoned: 'outline',
};

/** 待办列表（批次 20 从 plans-page.tsx 外提，守 260 行预警） */
export function PlanTodos({ todos }: { todos: WorkPlanView[] }) {
  const { t } = useI18n();
  return (
          <section className="space-y-2" data-testid="plans-todos">
            <h2 className="text-sm font-medium">{t('plans.todos')}</h2>
            {todos.length === 0 ? (
              <p className="text-xs text-muted-foreground">{t('plans.todoEmpty')}</p>
            ) : (
              todos.map((todo) => (
                <div key={todo.id} className="rounded-lg border bg-ui-card p-3">
                  <div className="flex items-center gap-2">
                    <Badge variant={STATUS_VARIANT[todo.status]}>
                      {t(`plans.status.${todo.status}`)}
                    </Badge>
                    <span className="text-xs text-muted-foreground">
                      {todo.completedSteps}/{todo.totalSteps}
                    </span>
                  </div>
                  <ul className="mt-2 space-y-1">
                    {todo.steps.map((step) => (
                      <li key={step.id} className="flex items-center gap-2 text-sm">
                        <Badge variant={step.status === 'done' ? 'success' : 'outline'}>
                          {t(`plans.stepStatus.${step.status}`)}
                        </Badge>
                        <span>{step.title}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))
            )}
          </section>
  );
}
