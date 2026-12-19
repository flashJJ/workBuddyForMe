import { vi } from 'vitest';
import {
  DEFAULT_AGENT_POLICY,
  type AgentPermissionMode,
} from '@wbfm/shared/schemas';
import { AttemptGrantStore, TicketStore } from '../../../services/action-tickets/index';
import type { Tool, ToolContext, ToolResult } from '../../../tools/types';
import type { GuardedToolDispatchInput } from '../../../tools/guard/guarded-tool-executor';
import { evaluateDesktopGate } from '../../../chat/tools/gate/desktop-gate';
import { summarizeArgs } from '../../../tools/tool-executor';
import type {
  DesktopActionGateMeta,
  DesktopActionRuntime,
  DesktopActionVerifier,
  TaskActionIndicator,
} from '../types';

/** 测试统一时钟：门控/运行时/票据状态机共用，避免跨源时间漂移导致过期 */
export const NOW = Date.now();

export function makeTool(
  name: string,
  permission: Tool['permission'] = 'danger',
): Tool & { run: ReturnType<typeof vi.fn> } {
  return {
    name,
    description: '',
    parameters: { type: 'object' },
    permission,
    run: vi.fn(async (): Promise<ToolResult> => ({ ok: true, output: 'raw-tool-ran', summary: '裸执行' })),
  };
}

export function makeToolCtx(): ToolContext {
  return { knowledgeBaseIds: [], retrieve: async () => [] };
}

export function makeGateMeta(
  toolName = 'mouse_click',
  args: Record<string, unknown> = { x: 5, y: 6 },
  options: {
    runId?: string;
    callId?: string;
    mode?: AgentPermissionMode;
    target?: { targetId: string; generation: number; source?: string } | null;
    origin?: string;
  } = {},
): DesktopActionGateMeta {
  const runId = options.runId ?? 'run-1';
  const evaluated = evaluateDesktopGate({
    server: 'builtin',
    toolName,
    callId: options.callId ?? 'call-1',
    permissionMode: options.mode ?? 'full_access',
    args,
    argsSummary: summarizeArgs(toolName, args),
    policy: DEFAULT_AGENT_POLICY,
    workspacePath: null,
    ...(options.origin ? { origin: options.origin } : {}),
    ...(options.target !== undefined ? { target: options.target } : {}),
    runId,
    taskScope: runId,
    actionGrants: null,
    now: NOW,
  });
  if (!evaluated.applicable) throw new Error('fixture: gate not applicable');
  if (evaluated.denied) throw new Error(`fixture: gate denied ${evaluated.denied.reasonCode}`);
  return {
    actionRequest: evaluated.actionRequest,
    actionPolicyDecision: evaluated.policyDecision,
    actionApproval: { kind: 'mode_allow' },
    targetSummary: evaluated.approval.targetSummary,
    ...(evaluated.normalized
      ? {
          normalizedRoute: evaluated.normalized.route,
          normalizedArgs: evaluated.normalized.normalized,
        }
      : {}),
  };
}

export interface DesktopRuntimeFixture {
  runtime: DesktopActionRuntime;
  dispatch: ReturnType<typeof vi.fn>;
  revalidateTarget: ReturnType<typeof vi.fn>;
  attemptGrants: AttemptGrantStore;
  ticketStore: TicketStore;
}

export function makeDesktopRuntime(
  options: {
    dispatchImpl?: (input: GuardedToolDispatchInput) => Promise<ToolResult> | ToolResult;
    verifier?: DesktopActionVerifier;
    indicator?: TaskActionIndicator;
    indicatorWindowMs?: number;
    recoveryWindowMs?: number;
    revalidateTarget?: ReturnType<typeof vi.fn>;
    getRunState?: DesktopActionRuntime['getRunState'];
    now?: () => number;
  } = {},
): DesktopRuntimeFixture {
  const now = options.now ?? (() => NOW);
  const attemptGrants = new AttemptGrantStore({ now });
  let seq = 0;
  const ticketStore = new TicketStore({
    now,
    generateTicketId: () => `ticket-test-${++seq}`,
  });
  const dispatch = vi.fn(
    options.dispatchImpl ??
      (async (): Promise<ToolResult> => ({ ok: true, output: 'dispatch-ok', summary: '已执行' })),
  );
  const revalidateTarget = options.revalidateTarget ?? vi.fn(async () => ({ ok: true }));
  const runtime: DesktopActionRuntime = {
    attemptGrants,
    ticketStore,
    revalidateTarget,
    dispatch,
    indicatorWindowMs: options.indicatorWindowMs ?? 0,
    recoveryWindowMs: options.recoveryWindowMs ?? 0,
    now,
    ...(options.verifier ? { verifier: options.verifier } : {}),
    ...(options.indicator ? { indicator: options.indicator } : {}),
    getRunState: options.getRunState ?? (() => ({ stopped: false, stopEpoch: 1, runGeneration: 1 })),
  };
  return { runtime, dispatch, revalidateTarget, attemptGrants, ticketStore };
}
