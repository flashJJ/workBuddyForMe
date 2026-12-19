import { randomUUID } from 'node:crypto';
import { DEFAULT_AGENT_POLICY } from '@wbfm/shared/schemas';
import type { ServiceDeps } from '../../services/base/deps';
import type { ToolContext, ToolResult } from '../../tools/types';
import { summarizeArgs } from '../../tools/tool-executor';
import { buildDesktopTrustedContext } from '../../tools/guard/desktop-trusted-context';
import { evaluateDesktopGate, type DesktopGateResult } from '../../chat/tools/gate/desktop-gate';
import { runDesktopActionLifecycle } from '../../agent/desktop-action/task-action-flow';
import type { DesktopActionGateMeta, DesktopActionRuntime } from '../../agent/desktop-action/types';
import type { FlowExecutionContext } from '../graph/types';

/**
 * v7.10 Task 4：flow tool 节点的桌面写执行适配。
 * - 仅在引擎完成交互式显式授权（approval='hitl'）后调用；
 * - 仍经参数策略评估 → 同一受控生命周期/唯一 GuardedToolExecutor；dispatch 缺失时失败关闭；
 * - runId 固定为 flow runId，父任务/子代理授权不能跨作用域派生。
 */
export function createFlowDesktopToolExecutor(input: {
  deps: ServiceDeps;
  runtime?: DesktopActionRuntime | null;
  runId: string;
  /** v7.10 Task 5：与 runControl 登记一致的代际/停止纪元 */
  runGeneration?: number;
  stopEpoch?: number;
  toolCtx: ToolContext;
  signal?: AbortSignal;
}): NonNullable<FlowExecutionContext['executeDesktopTool']> {
  return async ({ tool, args, approval }): Promise<ToolResult> => {
    if (approval !== 'hitl') {
      return { ok: false, output: '桌面写工具需要交互式显式授权。', summary: '未授权' };
    }
    const policy = input.deps.agentPolicy?.() ?? DEFAULT_AGENT_POLICY;
    const now = Date.now();
    const evaluated: DesktopGateResult = evaluateDesktopGate({
      server: 'builtin',
      toolName: tool.name,
      callId: `flow-${input.runId}-${randomUUID()}`,
      permissionMode: policy.defaultMode,
      args,
      argsSummary: summarizeArgs(tool.name, args),
      policy,
      workspacePath: null,
      runId: input.runId,
      taskScope: input.runId,
      ...(input.runGeneration !== undefined ? { runGeneration: input.runGeneration } : {}),
      ...(input.stopEpoch !== undefined ? { stopEpoch: input.stopEpoch } : {}),
      actionGrants: null,
      now,
    });
    if (!evaluated.applicable) {
      return { ok: false, output: `桌面写工具 ${tool.name} 不适用于 flow 入口。`, summary: '未执行' };
    }
    if (evaluated.denied) {
      return {
        ok: false,
        output: `桌面动作策略拒绝：${evaluated.denied.message}`,
        summary: `已拒绝：${evaluated.denied.reasonCode}`,
      };
    }
    const trusted = buildDesktopTrustedContext(tool.name, input.runId, policy);
    if (!trusted.ok) {
      return { ok: false, output: trusted.message, summary: '参数无效' };
    }
    const gate: DesktopActionGateMeta = {
      actionRequest: evaluated.actionRequest,
      actionPolicyDecision: evaluated.policyDecision,
      actionApproval: { kind: 'hitl', decision: 'allow', source: 'flow' },
      targetSummary: evaluated.approval.targetSummary,
      ...(evaluated.normalized
        ? {
            normalizedRoute: evaluated.normalized.route,
            normalizedArgs: evaluated.normalized.normalized,
          }
        : {}),
    };
    const report = await runDesktopActionLifecycle({
      deps: input.deps,
      entry: 'flow',
      tool,
      rawArgs: args,
      toolCtx: input.toolCtx,
      gate,
      scope: {
        runId: input.runId,
        runGeneration: input.runGeneration ?? 1,
        stopEpoch: input.stopEpoch ?? 1,
        source: 'flow',
        ...(trusted.value ? { trustedContext: trusted.value } : {}),
        isStopped: () => input.signal?.aborted === true,
      },
      runtime: input.runtime ?? null,
      ...(input.signal ? { signal: input.signal } : {}),
      remainingSteps: 0,
      recoveryUsed: false,
    });
    return report.result;
  };
}
