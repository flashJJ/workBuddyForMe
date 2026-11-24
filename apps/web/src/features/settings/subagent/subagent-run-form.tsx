'use client';

import * as React from 'react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/use-i18n';

const INPUT = 'h-9 w-full rounded-md border bg-ui-control px-2 text-sm';

export interface SubagentRunDraft {
  goal: string;
  cwd: string;
  allowDegraded: boolean;
}

/** v2.11：外部代理发起运行表单（v5.2 增加沙箱降级确认） */
export function SubagentRunForm({
  startPending,
  needsDegradeConfirm,
  onStart,
}: {
  startPending: boolean;
  needsDegradeConfirm: boolean;
  onStart(draft: SubagentRunDraft): Promise<void>;
}) {
  const { t } = useI18n();
  const [goal, setGoal] = React.useState('');
  const [cwd, setCwd] = React.useState('');
  const [allowDegraded, setAllowDegraded] = React.useState(false);
  const [canPickDirectory, setCanPickDirectory] = React.useState(false);

  React.useEffect(() => {
    setCanPickDirectory(Boolean(window.wbfm?.dialog));
  }, []);

  const submit = async () => {
    try {
      await onStart({ goal: goal.trim(), cwd: cwd.trim(), allowDegraded });
      setGoal('');
    } catch {
      // 错误提示由父组件 toast 处理
    }
  };

  return (
    <div className="space-y-2 border-t pt-3">
      <h4 className="text-sm font-medium">{t('subagent.runTitle')}</h4>
      <div className="space-y-1">
        <label className="text-sm" htmlFor="subagent-goal">
          {t('subagent.goal')}
        </label>
        <input
          id="subagent-goal"
          className={INPUT}
          placeholder={t('subagent.goalPlaceholder')}
          value={goal}
          onChange={(event) => setGoal(event.target.value)}
          data-testid="subagent-goal"
        />
      </div>
      <div className="space-y-1">
        <label className="text-sm" htmlFor="subagent-cwd">
          {t('subagent.cwd')}
        </label>
        <div className="flex gap-2">
          <input
            id="subagent-cwd"
            className={INPUT}
            value={cwd}
            onChange={(event) => setCwd(event.target.value)}
            data-testid="subagent-cwd"
          />
          {canPickDirectory && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                void window.wbfm?.dialog?.pickDirectory().then((picked) => {
                  if (picked) setCwd(picked);
                });
              }}
            >
              {t('subagent.pickDirectory')}
            </Button>
          )}
        </div>
      </div>
      {needsDegradeConfirm && (
        <label className="flex cursor-pointer items-start gap-2 rounded-md border border-dashed p-2 text-xs">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 rounded border-input"
            checked={allowDegraded}
            onChange={(event) => setAllowDegraded(event.target.checked)}
            data-testid="subagent-allow-degraded"
          />
          <span>
            <span className="font-medium">{t('subagent.sandboxAllowDegraded')}</span>
            <span className="mt-0.5 block text-muted-foreground">
              {t('subagent.sandboxAllowDegradedHint')}
            </span>
          </span>
        </label>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          size="sm"
          disabled={startPending || !goal.trim() || !cwd.trim()}
          onClick={() => void submit()}
        >
          {t('subagent.run')}
        </Button>
        <span className="text-xs text-muted-foreground">{t('subagent.approvalHint')}</span>
      </div>
    </div>
  );
}
