import type { FlowEventPayload, PermissionLevel } from '@wbfm/shared/types';
import type { ServiceDeps } from '../../services/base/deps';
import { executeEntryToolCall } from '../../tools/tool-executor';
import {
  createToolTurnBudget,
  recordToolBudgetUsage,
  toolBudgetExceeded,
} from '../../tools/budget/turn-budget';
import { resolveChatTargetForModelId } from '../../chat/context/model-resolver';
import { resolveEffectiveContextWindow } from '../../chat/context/window/effective-window';
import { createSettingsService } from '../../services/settings/settings-service';
import { DEFAULT_CONTEXT_TOKEN_BUDGET, RESEARCH_DEPTH_DEFAULT, type ResearchDepth } from '@wbfm/shared/constants';
import type { CachedWebPage } from '../../tools/types';
import type { CompiledFlow, FlowExecutionContext } from '../graph/types';
import { runFlow } from '../engine/engine';
import { createFlowRunStore } from './run-store';
import { evaluateUnattendedPolicy } from '../policy/policy-gate';
import { coerceHumanDecision } from './wait-registry';
import { createFlowDesktopToolExecutor } from './flow-desktop-tool';
import { isDesktopWriteTool } from '../../governance/policy';
import { getDesktopActionRuntime } from '../../agent/desktop-action/types';
import { beginRunControlScope } from '../../services/action-tickets/run-scope';
import type {
  FlowExecutionParams,
  FlowExecutor,
  FlowExecutorDeps,
} from './service/flow-execution-contracts';

export type {
  FlowExecutionParams,
  FlowExecutor,
  FlowExecutorDeps,
} from './service/flow-execution-contracts';

const humanKey = (runId: string, nodeId: string) => `${runId}:human:${nodeId}`;
const toolKey = (runId: string, nodeId: string) => `${runId}:tool:${nodeId}`;

/** v4.11：流程内工具预算同样按默认对话模型的窗口与检索深度解析 */
function resolveFlowBudgetScope(deps: ServiceDeps): { contextWindow: number; depth: ResearchDepth } {
  let contextWindow = DEFAULT_CONTEXT_TOKEN_BUDGET;
  try {
    contextWindow = resolveEffectiveContextWindow(resolveChatTargetForModelId(deps, null).model).effective;
  } catch {
    // 未配置默认模型：用兜底窗口
  }
  let depth: ResearchDepth = RESEARCH_DEPTH_DEFAULT;
  try {
    depth = createSettingsService(deps).get().searchSettings?.researchDepth ?? RESEARCH_DEPTH_DEFAULT;
  } catch {
    // 设置不可读：标准档
  }
  return { contextWindow, depth };
}

export function createFlowExecutor(executorDeps: FlowExecutorDeps): FlowExecutor {
  const { deps, runtime, runs, waiters, retrieval, active, agentRuns, desktopActions } = executorDeps;

  function execute(
    compiled: CompiledFlow,
    params: FlowExecutionParams,
  ): AsyncGenerator<FlowEventPayload> {
    const { runId, workflowId, version, input, trigger, interactive, unattendedPolicy } = params;
    const abort = new AbortController();
    // v7.10 Task 5：flow run 登记到统一 runControl 代际（stop-all/单 run 取消推进 stopEpoch 并中止）
    const runScope = beginRunControlScope({
      runControl: deps.desktopRunControl,
      runId,
      abortController: abort,
      ...(deps.cancelRunTickets ? { cancelRunTickets: deps.cancelRunTickets } : {}),
    });
    const signal = runScope.signal;
    active.set(runId, { abort });
    runs.startRun(runId);

    let hasBaselineSnapshot = false;
    // v4.11：流程内工具同样受单次运行的联网预算约束（对话里常把整条流程当一个工具调用）
    const scope = resolveFlowBudgetScope(deps);
    const toolBudget = createToolTurnBudget(scope.contextWindow, scope.depth);
    const toolContext = {
      signal,
      knowledgeBaseIds: [] as string[],
      visionCapable: false,
      // v4.11：流程运行内共享网页缓存，read_fetched 可续读
      webCache: new Map<string, CachedWebPage>(),
      retrieve: (query: string, topK: number) =>
        retrieval.retrieveMany({ knowledgeBaseIds: [], query, topK }),
    };

    const inner = runFlow(compiled, {
      workflowId,
      version,
      runId,
      input,
      trigger,
      interactive,
      signal,
      onlyNodeIds: params.onlyNodeIds,
      replayTargetId: params.replayTargetId,
      ...(params.checkpoint ? { checkpoint: params.checkpoint } : {}),
      ...(params.resumeReason ? { resumeReason: params.resumeReason } : {}),
      context: {
        resolveChatTarget: ({ modelId }) => resolveChatTargetForModelId(deps, modelId ?? null),
        recordContextSnapshot: (payload) => {
          // v4.10：首条基线必写，之后仅在截断时追加，控制事件量
          if (hasBaselineSnapshot && !payload.truncated) return;
          hasBaselineSnapshot = true;
          deps.events?.record({
            scope: 'flow',
            scopeId: runId,
            type: 'context_scene_snapshot',
            payload,
          });
        },
        retrieve: (query, knowledgeBaseId, topK) =>
          retrieval.retrieve({ knowledgeBaseId, query, topK }),
        resolveTool: async (name) => runtime.resolveTool(name)?.tool ?? null,
        executeTool: (tool, args) => {
          const denial = toolBudgetExceeded(toolBudget, tool.name);
          if (denial) return Promise.resolve(denial);
          return executeEntryToolCall('flow', tool, args, toolContext).then((result) => {
            recordToolBudgetUsage(toolBudget, result.output);
            return result;
          });
        },
        // v7.10 Task 4：桌面写工具仅经交互式授权后走受控生命周期（仍失败关闭，缺 dispatch 不写）
        executeDesktopTool: createFlowDesktopToolExecutor({
          deps,
          runtime: desktopActions ?? getDesktopActionRuntime(),
          runId,
          runGeneration: runScope.runGeneration,
          stopEpoch: runScope.stopEpoch,
          toolCtx: toolContext,
          signal,
        }),
        // v0.9：api/mcp 用创建 run 时固化的端点策略快照裁决（纯函数，不读 DB/不挂起）
        ...(unattendedPolicy
          ? {
              evaluateUnattended: (toolName: string, permission: PermissionLevel) =>
                evaluateUnattendedPolicy(unattendedPolicy, toolName, permission),
            }
          : {}),
        auditToolDenied: (input) =>
          deps.audit?.safeAppend({
            kind: 'flow_agent_tool_denied',
            actor: 'system',
            runId,
            reasonCode: input.reason,
            outcome: JSON.stringify(input),
          }),
        isToolExplicitlyDenied: (toolName) =>
          deps.permissions?.getPermission?.(toolName, 'all')?.action === 'deny',
        checkToolAllowed: (toolName, permission) => {
          if (deps.permissions?.getPermission?.(toolName, 'all')?.action === 'deny') return false;
          if (runtime.resolveTool(toolName)?.tool?.alwaysConfirm) return false;
          return (
            Boolean(deps.permissions?.isAllowed(toolName, permission, 'all')) ||
            Boolean(deps.taskGrants?.isGranted(toolName, runId))
          );
        },
        requestToolConfirmation: (req) => {
          const key = toolKey(runId, req.nodeId);
          const pending = waiters.request(key, signal);
          const approval = deps.approvals?.register(
            {
              id: `flow:${runId}:tool:${req.nodeId}`,
              source: 'flow',
              title: `工具节点授权：${req.toolName}`,
              tool: req.toolName,
              permission: req.permission,
              argsSummary: req.argsSummary,
              runId,
              deepLink: `/flows/${params.workflowId}?run=${runId}`,
            },
            (decision) => {
              waiters.resolve(key, decision.action === 'allow');
            },
          );
          if (approval) void pending.finally(() => approval.remove());
          return pending.then((payload) => {
            const allowed = payload === true;
            // v7.10 Task 4：桌面写工具不写旧工具名 grant（仅交互式逐次确认 + 执行链）
            if (allowed && !isDesktopWriteTool(req.toolName)) deps.taskGrants?.grant(req.toolName, runId);
            return allowed;
          });
        },
        requestHuman: (nodeId) => {
          const key = humanKey(runId, nodeId);
          const pending = waiters.request(key, signal);
          const approval = deps.approvals?.register(
            {
              id: `flow:${runId}:human:${nodeId}`,
              source: 'flow',
              title: `人工审核：${nodeId}`,
              runId,
              deepLink: `/flows/${params.workflowId}?run=${runId}`,
            },
            (decision) => {
              waiters.resolve(key, {
                approved: decision.action === 'allow',
                values: decision.values ?? {},
              });
            },
          );
          if (approval) void pending.finally(() => approval.remove());
          return pending.then((payload) => coerceHumanDecision(payload));
        },
        // v1.4 agent 节点：协作随流程信号取消；节点 id 即 node_execution 关联键
        ...(agentRuns
          ? {
              startAgentCollab: (input: Parameters<NonNullable<FlowExecutionContext['startAgentCollab']>>[0]) =>
                agentRuns.startFlowNode({ ...input, signal }),
            }
          : {}),
      },
    });

    // 续跑：复用已落库的节点执行行，避免同一节点产生重复记录
    const initialNodeExecIds = params.checkpoint
      ? new Map(runs.listNodeExecutions(runId).map((node) => [node.nodeId, node.id]))
      : undefined;
    const store = createFlowRunStore(runs, initialNodeExecIds);
    return (async function* wrapped() {
      try {
        for await (const event of inner) {
          store.persist(event);
          yield event;
        }
      } finally {
        active.delete(runId);
        deps.taskGrants?.clear(runId);
        runScope.finish();
      }
    })();
  }

  return { execute };
}
