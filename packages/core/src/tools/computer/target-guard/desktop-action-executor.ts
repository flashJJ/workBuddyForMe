import type { SpatialTarget } from '@wbfm/shared/schemas';
import type { ActionTargetGuardResult } from './action-target-guard';
import {
  planDesktopActionExecution,
  type DesktopActionChannel,
  type DesktopActionChannelPlan,
  type DesktopActionExecutionInput,
} from './desktop-action-planner';

export type {
  DesktopActionChannel,
  DesktopActionChannelPlan,
  DesktopActionExecutionInput,
  DesktopActionPlanResult,
  DesktopCoordinateBinding,
  DesktopExecutionCapabilities,
} from './desktop-action-planner';
export { planDesktopActionExecution } from './desktop-action-planner';

/**
 * v7.10 Task 3：DesktopActionExecutor 执行编排。
 * 结构化动作失败默认停止；只有显式允许且重新只读复核通过时，才降级到元素中心/坐标兜底；
 * 绝不自动退化为旧截图坐标或随机坐标点击。
 */

export interface DesktopActionInvokeOutcome {
  ok: boolean;
  reasonCode?: string;
  message?: string;
}

export interface DesktopActionExecutionPorts {
  invokeBrowserDom?: (input: {
    plan: DesktopActionChannelPlan;
    target: SpatialTarget;
    guard: ActionTargetGuardResult & { ok: true };
    toolName: string;
    args: Readonly<Record<string, unknown>>;
  }) => Promise<DesktopActionInvokeOutcome | void> | DesktopActionInvokeOutcome | void;
  invokeUiaInvoke?: DesktopActionExecutionPorts['invokeBrowserDom'];
  invokeElementCenter?: DesktopActionExecutionPorts['invokeBrowserDom'];
  invokeCoordinate?: DesktopActionExecutionPorts['invokeBrowserDom'];
}

export interface ExecuteDesktopActionInput extends DesktopActionExecutionInput {
  ports: DesktopActionExecutionPorts;
  /** 结构化动作失败后是否允许经重新只读复核降级 */
  allowFallbackAfterStructuredFailure?: boolean;
  recheckAfterStructuredFailure?: () => Promise<
    | { ok: true; target: SpatialTarget; guard: ActionTargetGuardResult }
    | { ok: false; reasonCode?: string; message?: string }
  >;
}

export interface DesktopActionExecutionResult {
  ok: boolean;
  channel: DesktopActionChannel | 'none';
  plan?: DesktopActionChannelPlan;
  reasonCode?: string;
  message?: string;
  outcome?: DesktopActionInvokeOutcome;
  fallbackUsed?: boolean;
}

function normalizeOutcome(value: DesktopActionInvokeOutcome | void): DesktopActionInvokeOutcome {
  return value === undefined ? { ok: true } : value;
}

async function invokePointPlan(
  input: ExecuteDesktopActionInput,
  plan: DesktopActionChannelPlan,
): Promise<DesktopActionExecutionResult> {
  const guard = input.guard;
  if (!guard.ok) {
    return { ok: false, channel: 'none', reasonCode: guard.reasonCode, message: guard.message };
  }
  const port = plan.channel === 'coordinate'
    ? input.ports.invokeCoordinate
    : input.ports.invokeElementCenter;
  if (!port) {
    return {
      ok: false, channel: plan.channel, plan, reasonCode: 'CHANNEL_PORT_UNAVAILABLE',
      message: '缺少对应执行端口',
    };
  }
  try {
    const outcome = normalizeOutcome(await port({
      plan, target: input.target, guard, toolName: input.toolName, args: input.args,
    }));
    if (!outcome.ok) {
      return {
        ok: false, channel: plan.channel, plan, outcome,
        reasonCode: outcome.reasonCode ?? 'ACTION_CHANNEL_FAILED',
        ...(outcome.message ? { message: outcome.message } : {}),
      };
    }
    return { ok: true, channel: plan.channel, plan, outcome };
  } catch {
    return {
      ok: false, channel: plan.channel, plan, reasonCode: 'ACTION_CHANNEL_FAILED', message: '执行端口异常',
    };
  }
}

export async function executeDesktopAction(
  input: ExecuteDesktopActionInput,
): Promise<DesktopActionExecutionResult> {
  const planned = planDesktopActionExecution(input);
  if (!planned.ok) {
    return { ok: false, channel: 'none', reasonCode: planned.reasonCode, message: planned.message };
  }
  const plan = planned.plan;
  if (plan.channel === 'element-center' || plan.channel === 'coordinate') {
    return invokePointPlan(input, plan);
  }
  const guard = input.guard;
  if (!guard.ok) return { ok: false, channel: 'none', reasonCode: guard.reasonCode, message: guard.message };
  const structuredPort = plan.channel === 'structured-browser-dom'
    ? input.ports.invokeBrowserDom
    : input.ports.invokeUiaInvoke;
  const structuredOutcome: DesktopActionInvokeOutcome = structuredPort
    ? normalizeOutcome(await structuredPort({
        plan, target: input.target, guard, toolName: input.toolName, args: input.args,
      }))
    : { ok: false, reasonCode: 'CHANNEL_PORT_UNAVAILABLE', message: '缺少结构化动作端口' };
  if (structuredOutcome.ok) {
    return { ok: true, channel: plan.channel, plan, outcome: structuredOutcome };
  }
  if (!input.allowFallbackAfterStructuredFailure || !input.recheckAfterStructuredFailure) {
    return {
      ok: false, channel: plan.channel, plan, outcome: structuredOutcome,
      reasonCode: structuredOutcome.reasonCode ?? 'STRUCTURED_ACTION_FAILED',
      message: structuredOutcome.message ?? '结构化动作失败，未重新复核前不自动降级坐标点击',
    };
  }
  let rechecked: Awaited<ReturnType<NonNullable<ExecuteDesktopActionInput['recheckAfterStructuredFailure']>>>;
  try {
    rechecked = await input.recheckAfterStructuredFailure();
  } catch {
    rechecked = { ok: false, reasonCode: 'RECHECK_FAILED', message: '结构化失败后的重新复核异常' };
  }
  if (!rechecked.ok) {
    return {
      ok: false, channel: plan.channel, plan, outcome: structuredOutcome,
      reasonCode: rechecked.reasonCode ?? 'RECHECK_FAILED',
      message: '结构化动作失败且重新复核未通过，停止执行',
    };
  }
  if (!rechecked.guard.ok) {
    return {
      ok: false, channel: plan.channel, plan, outcome: structuredOutcome,
      reasonCode: rechecked.guard.reasonCode,
      message: '结构化动作失败且重新复核未通过，停止执行',
    };
  }
  const fallbackPlanned = planDesktopActionExecution({
    ...input,
    target: rechecked.target,
    guard: rechecked.guard,
    capabilities: { ...(input.capabilities ?? {}), browserDom: false, uiaInvoke: false },
  });
  if (!fallbackPlanned.ok) {
    return {
      ok: false, channel: plan.channel, plan, reasonCode: fallbackPlanned.reasonCode,
      message: fallbackPlanned.message,
    };
  }
  if (
    fallbackPlanned.plan.channel === 'structured-browser-dom' ||
    fallbackPlanned.plan.channel === 'structured-uia-invoke'
  ) {
    return {
      ok: false, channel: plan.channel, plan, reasonCode: 'STRUCTURED_FALLBACK_FORBIDDEN',
      message: '复核后不得重试结构化动作',
    };
  }
  const fallbackResult = await invokePointPlan(
    { ...input, target: rechecked.target, guard: rechecked.guard },
    fallbackPlanned.plan,
  );
  return { ...fallbackResult, fallbackUsed: true };
}
