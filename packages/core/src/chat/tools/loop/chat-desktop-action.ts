import { DEFAULT_AGENT_POLICY } from '@wbfm/shared/schemas';
import type { ToolContext, ToolResult } from '../../../tools/types';
import { executeEntryCall } from '../../../tools/tool-executor';
import { buildDesktopTrustedContext } from '../../../tools/guard/desktop-trusted-context';
import { runDesktopActionLifecycle } from '../../../agent/desktop-action/task-action-flow';
import { getDesktopActionRuntime } from '../../../agent/desktop-action/types';
import type { ToolStepContext, ReadyToolCall } from './tool-call-step';

/**
 * v7.10 Task 4：聊天入口的工具执行分派。
 * - 普通工具（含只读桌面工具）保持原 executeEntryCall('chat', ...) 行为；
 * - 桌面写工具持有门控放行的 ActionRequest 时，走同一受控生命周期/唯一 GuardedToolExecutor；
 *   缺运行时或 dispatch 时失败关闭，不调用底层工具，也不能借父 run 派生写能力。
 */
export async function executeChatPreparedTool(
  ctx: ToolStepContext,
  prepared: ReadyToolCall,
  callToolCtx: ToolContext,
): Promise<ToolResult> {
  const tool = prepared.tool;
  const gate = prepared.desktopGate;
  if (!tool || !gate) {
    return executeEntryCall('chat', prepared.tool!, prepared.call, callToolCtx);
  }
  const toolName = prepared.call.function.name;
  const policy = ctx.deps.agentPolicy?.() ?? DEFAULT_AGENT_POLICY;
  const trusted = buildDesktopTrustedContext(toolName, gate.actionRequest.runId, policy);
  const trustedContext = trusted.ok ? trusted.value ?? null : null;
  const runGeneration = ctx.desktopRun?.runGeneration ?? 1;
  const stopEpoch = ctx.desktopRun?.stopEpoch ?? 1;
  const report = await runDesktopActionLifecycle({
    deps: ctx.deps,
    entry: 'chat',
    tool,
    rawArgs: prepared.args,
    toolCtx: callToolCtx,
    gate,
    scope: {
      runId: gate.actionRequest.runId,
      runGeneration,
      stopEpoch,
      source: 'chat',
      ...(ctx.desktopRun?.providerIdentity
        ? { providerIdentity: ctx.desktopRun.providerIdentity }
        : {}),
      ...(trustedContext ? { trustedContext } : {}),
      isStopped: () => ctx.signal?.aborted === true,
    },
    runtime: ctx.desktopActions ?? getDesktopActionRuntime(),
    ...(ctx.signal ? { signal: ctx.signal } : {}),
    remainingSteps: 0,
    recoveryUsed: false,
  });
  return report.result;
}
