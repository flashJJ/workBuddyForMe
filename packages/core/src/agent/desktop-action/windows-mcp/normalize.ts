import type { McpToolCallOutcome } from '../../../mcp/call/result';
import { externalRefDigest, parseWindowsMcpSnapshot } from '../../../computer';

/** v7.10 Task 6：Windows-MCP 结果为最小化观察/动作摘要（审计不含原始输出/标题/正文）。 */
export interface WindowsMcpObservation {
  provider: 'external:windows-mcp';
  windowCount: number;
  elementCount: number;
  truncated: boolean;
  elements: Array<{
    controlType: string;
    nameDigest: string;
    center: { x: number; y: number };
    action: string | null;
  }>;
}

export type WindowsMcpActionStatus = 'succeeded' | 'failed' | 'cancelled' | 'outcome_unknown';

export interface WindowsMcpActionResult {
  ok: boolean;
  tool: string;
  mode: string | null;
  status: WindowsMcpActionStatus;
  outcomeUnknown: boolean;
  outputBytes: number;
  summary: string;
  /** 仅 App launch_executable 成功时归一出的自有子进程 PID（供调用方追踪/清理，不写审计）。 */
  spawnedPid?: number;
}

const READ_ONLY_TOOLS: ReadonlySet<string> = new Set(['DisplayInventory', 'Snapshot', 'Screenshot', 'State', 'Wait']);

export function isWindowsMcpReadOnlyTool(tool: string): boolean {
  return READ_ONLY_TOOLS.has(tool);
}

function outcomeStatus(outcome: McpToolCallOutcome | null | undefined): WindowsMcpActionStatus {
  if (!outcome) return 'failed';
  if (outcome.status === 'outcome_unknown' || outcome.outcomeUnknown === true) return 'outcome_unknown';
  if (outcome.status === 'cancelled') return 'cancelled';
  if (!outcome.ok || outcome.isError) return 'failed';
  // Windows-MCP 的 FileSystem/App 部分错误以文本 "Error: ..." 返回且 isError=false；归一为失败（不回显原文）。
  if (typeof outcome.output === 'string' && /^\s*(error|exception)\s*[:：]/i.test(outcome.output)) return 'failed';
  return 'succeeded';
}

export function normalizeWindowsMcpSnapshot(output: string): WindowsMcpObservation | null {
  const parsed = parseWindowsMcpSnapshot(output);
  if (!parsed) return null;
  const elements: WindowsMcpObservation['elements'] = [];
  for (const win of parsed.windows) {
    for (const element of win.elements) {
      if (!element.center) continue;
      elements.push({
        controlType: element.role,
        nameDigest: `sha256:${externalRefDigest(element.name)}`,
        center: { x: element.center.x, y: element.center.y },
        action: element.action,
      });
    }
  }
  return {
    provider: 'external:windows-mcp',
    windowCount: parsed.windows.length,
    elementCount: elements.length,
    truncated: parsed.truncated,
    elements: elements.slice(0, 200),
  };
}

export function normalizeWindowsMcpToolOutcome(
  tool: string,
  args: Record<string, unknown>,
  outcome: McpToolCallOutcome | null | undefined,
): { actionResult: WindowsMcpActionResult; observation?: WindowsMcpObservation } {
  const mode = typeof args.mode === 'string' ? args.mode.slice(0, 40) : null;
  const status = outcomeStatus(outcome);
  const ok = status === 'succeeded';
  const output = typeof outcome?.output === 'string' ? outcome.output : '';
  const actionResult: WindowsMcpActionResult = {
    ok,
    tool: tool.slice(0, 60),
    mode,
    status,
    outcomeUnknown: status === 'outcome_unknown',
    outputBytes: output.length,
    summary: `${tool.slice(0, 40)}${mode ? `:${mode.slice(0, 30)}` : ''} ${status}` +
      (status === 'outcome_unknown' ? '（结果未知，不会自动重试）' : ''),
  };
  if (!ok) return { actionResult };
  if (tool === 'App') {
    try {
      const parsed = JSON.parse(output) as { pid?: unknown };
      if (typeof parsed?.pid === 'number' && Number.isInteger(parsed.pid) && parsed.pid > 0) {
        return { actionResult: { ...actionResult, spawnedPid: parsed.pid } };
      }
    } catch {
      // 非 JSON 输出不提取 PID，保持最小摘要
    }
  }
  if (tool === 'Snapshot') {
    const observation = normalizeWindowsMcpSnapshot(output);
    if (!observation) {
      return {
        actionResult: {
          ...actionResult,
          ok: false,
          status: 'failed',
          summary: `${tool}:${mode ?? 'default'} invalid-observation`,
        },
      };
    }
    return { actionResult, observation };
  }
  return { actionResult };
}
