/** 桌面动作执行记录构造与运行态绑定（从 gated-desktop-execution.ts 外提，守 260 行预警） */
import type { Tool, ToolContext } from '../../../tools/types';
import type { ToolEntryId } from '../../../tools/guard/entry-matrix';
import type { DesktopRunStateProvider } from '../../../tools/guard/desktop-execution-authorizer';
import { toolFailure } from '../execution-support';
import type {
  DesktopActionExecutionRecord,
  DesktopActionGateMeta,
  DesktopActionRunScope,
  DesktopActionRuntime,
} from '../types';

export interface ExecuteGatedDesktopActionInput {
  entry: ToolEntryId;
  tool: Tool;
  rawArgs: unknown;
  toolCtx: ToolContext;
  gate: DesktopActionGateMeta;
  scope: DesktopActionRunScope;
  runtime?: DesktopActionRuntime | null;
  timeoutMs?: number;
  signal?: AbortSignal;
  now?: () => number;
}

export type ExecutionRecordOverrides = Partial<DesktopActionExecutionRecord> &
  Pick<DesktopActionExecutionRecord, 'result' | 'outcome'>;

export function buildExecutionRecordBase(
  input: ExecuteGatedDesktopActionInput,
  overrides: ExecutionRecordOverrides,
): DesktopActionExecutionRecord {
  const request = input.gate.actionRequest;
  return {
    actionRequest: request,
    targetSummary: input.gate.targetSummary ?? request.target.targetId,
    policyDecision: input.gate.actionPolicyDecision,
    approval: input.scope.approval ?? input.gate.actionApproval ?? null,
    attemptId: '',
    grantId: '',
    route: input.gate.normalizedRoute ?? '',
    grantState: null,
    dispatched: false,
    normalizedArgsHash: request.action.argsHash,
    observationGeneration: request.target.generation,
    runGeneration: input.scope.runGeneration,
    stopEpoch: input.scope.stopEpoch,
    ...overrides,
  };
}

export function buildDeniedExecutionRecord(
  base: (overrides: ExecutionRecordOverrides) => DesktopActionExecutionRecord,
  toolName: string,
  reason: string,
  extra: Partial<DesktopActionExecutionRecord> = {},
): DesktopActionExecutionRecord {
  return base({
    result: toolFailure(toolName, 'desktop_args_mismatch', reason),
    outcome: 'denied',
    guardErrorCode: 'desktop_args_mismatch',
    ...extra,
  });
}

export function bindRunStateProvider(
  runtime: DesktopActionRuntime | null | undefined,
  scope: DesktopActionRunScope,
  signal?: AbortSignal,
): DesktopRunStateProvider | undefined {
  const provider = runtime?.getRunState as DesktopRunStateProvider | undefined;
  if (!provider) return undefined;
  return (query) => {
    const state = provider(query);
    if (!state) return null;
    return { ...state, stopped: state.stopped || scope.isStopped?.() === true || signal?.aborted === true };
  };
}
