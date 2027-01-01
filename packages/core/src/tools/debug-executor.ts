import { TOOL_TIMEOUT_MS } from '@wbfm/shared/constants';
import { executeEntryToolCall } from './tool-executor';
import type { ToolResult } from './types';
import type { ToolRuntime } from './tool-runtime';
import type { AuditAppendInput } from '../governance/audit';
import { isDesktopWriteTool } from '../governance/policy';

/** MCP 工具调试执行超时：60s（远程调用慢于本地内置工具） */
export const DEBUG_MCP_TIMEOUT_MS = 60_000;

export interface DebugExecuteParams {
  runtime: ToolRuntime;
  name: string;
  args: unknown;
  signal?: AbortSignal;
  /** v7.70 SEC-03：调试台执行审计（只读允许/拒绝都写；不落参数正文） */
  audit?: { safeAppend(input: AuditAppendInput): unknown };
}

/**
 * v0.6 M4 调试台执行器：用户在设置页主动选工具填参试跑，不经模型/熔断/HITL。
 *
 * 与对话内执行路径的差异：
 * - 不查询工具熔断状态（用户主动操作即授权）；
 * - 不走对话 HITL，但 v7.70 SEC-03 起只允许 permission=read 的工具；
 *   非只读工具在进入执行器前直接拒绝，并写 debug_tool_executed 审计；
 * - 不落 trace 与 SSE 事件，结果直接返回给面板渲染。
 *
 * MCP 工具超时 60s（远程调用慢），内置工具沿用 TOOL_TIMEOUT_MS（15s）。
 */
export async function debugExecuteTool(params: DebugExecuteParams): Promise<ToolResult> {
  const { runtime, name, args, signal, audit } = params;
  const auditedTool = name.slice(0, 200);
  const auditAttempt = (
    decision: 'allow' | 'deny',
    reasonCode: string,
    outcome: string,
  ): void => {
    audit?.safeAppend({
      kind: 'debug_tool_executed',
      actor: 'user',
      tool: auditedTool,
      decision,
      reasonCode,
      outcome,
    });
  };

  const resolved = runtime.resolveTool(name);
  if (!resolved) {
    auditAttempt('deny', 'tool_unavailable', 'resolved:false');
    return {
      ok: false,
      output: `工具 ${name} 不存在或未启用。请在助手或 MCP 服务器配置中启用后再试。`,
      summary: '工具未启用',
    };
  }

  // SEC-03：调试台是常驻 HTTP 入口，不能成为 MCP write/danger 的免审批旁路。
  // 仅放行 permission=read；桌面写工具保留既有 desktop_write_disabled_entry 语义。
  const permission = resolved.tool.permission;
  if (permission !== 'read') {
    const desktopWrite = isDesktopWriteTool(name);
    auditAttempt(
      'deny',
      'debug_read_only',
      `permission:${permission};source:${resolved.source};desktopWrite:${desktopWrite}`,
    );
    return {
      ok: false,
      output: `工具 ${name}（permission=${permission}）不能在调试台执行；调试台仅允许只读工具，入口 debug_executor 已拒绝。`,
      summary: desktopWrite ? '已拒绝：desktop_write_disabled_entry' : 'debug_read_only',
    };
  }

  const ctx = runtime.createDebugToolContext(signal);
  const timeoutMs =
    resolved.source === 'builtin'
      ? (resolved.tool.timeoutMs ?? TOOL_TIMEOUT_MS)
      : DEBUG_MCP_TIMEOUT_MS;
  const result = await executeEntryToolCall('debug_executor', resolved.tool, args, ctx, timeoutMs);
  auditAttempt(
    'allow',
    'debug_read_only',
    `permission:read;source:${resolved.source};ok:${result.ok}`,
  );
  return result;
}
