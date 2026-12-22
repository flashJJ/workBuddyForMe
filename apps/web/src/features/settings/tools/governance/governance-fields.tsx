import * as React from 'react';
import type { AgentPermissionMode } from '@wbfm/shared/schemas';
import type { MessageKey } from '@wbfm/shared/i18n';

const INPUT = 'h-9 w-full rounded-md border bg-ui-control px-2 text-sm';

/** 与 agentPolicySchema.limits 的区间保持一致；输入即钳制，避免提交被 400 拒绝 */
export const LIMIT_RANGES = {
  maxSteps: { min: 1, max: 50 },
  maxRuntimeMinutes: { min: 1, max: 60 },
  maxWritesPerRun: { min: 1, max: 1000 },
  maxExternalCallsPerRun: { min: 1, max: 200 },
} as const;

function clampInt(value: string, min: number, max: number): number {
  const parsed = Math.round(Number(value));
  if (!Number.isFinite(parsed)) return min;
  return Math.min(max, Math.max(min, parsed));
}

/** 数值型限额输入：输入即钳制到合法区间，保证提交的策略能通过 schema 校验 */
export function LimitField(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="flex flex-col gap-1 text-xs text-muted-foreground">
      {props.label}
      <input
        className={INPUT}
        type="number"
        min={props.min}
        max={props.max}
        value={props.value}
        onChange={(event) => props.onChange(clampInt(event.target.value, props.min, props.max))}
      />
    </label>
  );
}

export const MODE_KEYS: Record<AgentPermissionMode, MessageKey> = {
  confirm_each: 'tasks.governance.modes.confirm_each',
  auto_edits: 'tasks.governance.modes.auto_edits',
  smart_approve: 'tasks.governance.modes.smart_approve',
  plan_only: 'tasks.governance.modes.plan_only',
  full_access: 'tasks.governance.modes.full_access',
};

export const MODES: AgentPermissionMode[] = [
  'confirm_each',
  'auto_edits',
  'smart_approve',
  'plan_only',
  'full_access',
];
