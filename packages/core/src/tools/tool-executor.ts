import { TOOL_TIMEOUT_MS } from '@wbfm/shared/constants';
import type { DesktopTrustedContext } from '@wbfm/shared/schemas';
import { isDesktopWriteTool } from '../governance/policy';
import type { Tool, ToolContext, ToolResult } from './types';
import { ToolArgError } from './types';
import { maybeSpillOutput } from './spill';
import { getToolEntryDescriptor, type ToolEntryId } from './guard/entry-matrix';
import type { ActionContext } from './guard/action-context';
import type { DesktopExecutionAuthorization } from './guard/desktop-execution-authorizer';
import {
  authorizeAndExecuteToolCall,
  type GuardedToolDispatchInput,
  type GuardedToolErrorCode,
} from './guard/guarded-tool-executor';

const SUMMARY_MAX_LENGTH = 120;

/** 入口层拒绝码：GuardedToolExecutor 错误码 + 入口显式 disabled */
export type EntryToolErrorCode = GuardedToolErrorCode | 'desktop_write_disabled_entry';

export interface EntryToolExecutionOptions {
  /** 仅 core 服务端可信域可提供；默认不传时桌面写失败关闭 */
  actionContext?: ActionContext | null;
  now?: () => number;
  /** v7.10 Task 2：服务端最终授权链与受信分发（仅测试/后续接线显式注入；缺省仍失败关闭） */
  authorization?: DesktopExecutionAuthorization | null;
  dispatch?: (input: GuardedToolDispatchInput) => Promise<ToolResult> | ToolResult;
  trustedContext?: DesktopTrustedContext | null;
  /** v7.10 Task 4：入口/GuardedToolExecutor 拒绝时回报错误码（便于执行链记录真实结果码） */
  onGuardDenied?: (errorCode: EntryToolErrorCode, message: string) => void;
}

/** 界面摘要统一裁剪，避免超长结果撑爆工具卡片 */
export function clipSummary(text: string): string {
  const compact = text.replace(/\s+/g, ' ').trim();
  return compact.length > SUMMARY_MAX_LENGTH ? `${compact.slice(0, SUMMARY_MAX_LENGTH)}…` : compact;
}

function entryDeniedResult(
  toolName: string,
  errorCode: EntryToolErrorCode,
  message: string,
): ToolResult {
  return {
    ok: false,
    output: `工具 ${toolName} 被拒绝执行（${errorCode}）：${message}`,
    summary: `已拒绝：${errorCode}`,
    evidence: {
      source: toolName,
      coverage: '未执行',
      limitations: [`${errorCode}：${message}`],
      capturedAt: new Date().toISOString(),
    },
  };
}

/**
 * 底层工具调用核心：只负责超时、异常归一与溢出；不判定权限，不得作为桌面写入口直接调用。
 */
async function runToolCallCore(
  tool: Tool,
  rawArgs: unknown,
  ctx: ToolContext,
  timeoutMs?: number,
): Promise<ToolResult> {
  const start = Date.now();
  const limitMs = timeoutMs ?? tool.timeoutMs ?? TOOL_TIMEOUT_MS;
  try {
    const timeoutSignal = AbortSignal.timeout(limitMs);
    const signal = ctx.signal
      ? AbortSignal.any([ctx.signal, timeoutSignal])
      : timeoutSignal;
    const result = await tool.run(rawArgs, { ...ctx, signal });
    // v2.9：超大输出溢出为预览 + spill:// 引用
    const spilled = maybeSpillOutput(result.output);
    return {
      ok: result.ok,
      output: spilled.output,
      summary: clipSummary(result.summary || result.output),
      ...(result.citations ? { citations: result.citations } : {}),
      ...(result.images?.length ? { images: result.images } : {}),
      ...(result.substeps?.length ? { substeps: result.substeps } : {}),
      ...(result.artifacts?.length ? { artifacts: result.artifacts } : {}),
      ...(result.evidence ? { evidence: result.evidence } : {}),
      ...(result.needsLocalSearchStart
        ? { needsLocalSearchStart: result.needsLocalSearchStart }
        : {}),
      ...(result.desktopObservation && result.desktopObservation.targets.length > 0
        ? { desktopObservation: result.desktopObservation }
        : {}),
      ...(result.outcomeUnknown ? { outcomeUnknown: true } : {}),
    };
  } catch (error) {
    const durationMs = Date.now() - start;
    if (error instanceof ToolArgError) {
      return {
        ok: false,
        output: `工具 ${tool.name} 参数错误：${error.message}。请检查参数后重试，或直接回答用户。`,
        summary: `参数错误：${error.message}`,
        evidence: {
          source: tool.name,
          coverage: '未执行',
          limitations: [`参数错误：${error.message}`],
          capturedAt: new Date().toISOString(),
        },
      };
    }
    const aborted = ctx.signal?.aborted;
    const timedOut = durationMs >= limitMs;
    const reason = aborted ? '用户已中断' : timedOut ? `执行超过 ${limitMs / 1000}s 超时` : '执行失败';
    const detail = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      output: `工具 ${tool.name} ${reason}：${detail}`,
      summary: `${reason}`,
      evidence: {
        source: tool.name,
        coverage: '未完成',
        limitations: [`${reason}：${detail}`],
        capturedAt: new Date().toISOString(),
      },
    };
  }
}

/**
 * v7.10 Task 0 唯一入口执行适配层（TR-0.1）：
 * - 入口矩阵 disabled 的桌面写工具直接拒绝（desktop_write_disabled_entry）；
 * - 其余一律经 authorizeAndExecuteToolCall；桌面写工具无 ActionContext 默认拒绝，
 *   有合法上下文也因 AttemptGrant/RouteTicket/在线 redeem 未接线而 desktop_write_unavailable；
 * - 非桌面写工具（含只读桌面工具）保持既有超时/参数错误/结果归一行为。
 */
export async function executeEntryToolCall(
  entry: ToolEntryId,
  tool: Tool,
  rawArgs: unknown,
  ctx: ToolContext,
  timeoutMs?: number,
  options?: EntryToolExecutionOptions,
): Promise<ToolResult> {
  const descriptor = getToolEntryDescriptor(entry);
  if (descriptor.desktopWrite === 'disabled' && isDesktopWriteTool(tool.name)) {
    const message = `入口 ${entry}（${descriptor.label}）禁止执行桌面写工具：${descriptor.note}`;
    options?.onGuardDenied?.('desktop_write_disabled_entry', message);
    return entryDeniedResult(tool.name, 'desktop_write_disabled_entry', message);
  }
  const guarded = await authorizeAndExecuteToolCall({
    toolName: tool.name,
    rawArgs,
    context: options?.actionContext ?? null,
    execute: (args) => runToolCallCore(tool, args, ctx, timeoutMs),
    ...(options?.authorization ? { authorization: options.authorization } : {}),
    ...(options?.dispatch ? { dispatch: options.dispatch } : {}),
    ...(options?.trustedContext ? { trustedContext: options.trustedContext } : {}),
    ...(ctx.signal ? { signal: ctx.signal } : {}),
    ...(options?.now ? { now: options.now } : {}),
  });
  if (!guarded.ok) {
    options?.onGuardDenied?.(guarded.errorCode, guarded.message);
    return entryDeniedResult(tool.name, guarded.errorCode, guarded.message);
  }
  return guarded.result;
}

/** 解析上游工具调用的 JSON 参数；非法 JSON 抛 ToolArgError */
export function parseToolArgs(call: { function: { arguments: string } }): unknown {
  const raw = call.function.arguments?.trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new ToolArgError('参数不是合法 JSON');
  }
}

/**
 * 入口执行适配层的 ToolCall 便捷版：先解析 JSON 参数，再进 executeEntryToolCall。
 * 参数解析失败同样归一为 ok:false 结果；桌面写入口语义与 executeEntryToolCall 一致。
 */
export async function executeEntryCall(
  entry: ToolEntryId,
  tool: Tool,
  call: { function: { arguments: string } },
  ctx: ToolContext,
  timeoutMs?: number,
  options?: EntryToolExecutionOptions,
): Promise<ToolResult> {
  let args: unknown = {};
  try {
    args = parseToolArgs(call);
  } catch (error) {
    const message = error instanceof ToolArgError ? error.message : '参数解析失败';
    return {
      ok: false,
      output: `工具 ${tool.name} 参数错误：${message}。请检查参数后重试，或直接回答用户。`,
      summary: '参数错误',
    };
  }
  return executeEntryToolCall(entry, tool, args, ctx, timeoutMs, options);
}

/**
 * 兼容入口：底层只读测试/内部调用。
 * 按入口矩阵 legacy_direct（disabled）处理，桌面写工具一律拒绝，不能作为写入口。
 */
export async function executeToolCall(
  tool: Tool,
  rawArgs: unknown,
  ctx: ToolContext,
  timeoutMs?: number,
): Promise<ToolResult> {
  return executeEntryToolCall('legacy_direct', tool, rawArgs, ctx, timeoutMs);
}

/** 兼容入口：同 executeToolCall，按 legacy_direct（disabled）拒绝桌面写工具 */
export async function executeCall(
  tool: Tool,
  call: { function: { arguments: string } },
  ctx: ToolContext,
  timeoutMs?: number,
): Promise<ToolResult> {
  return executeEntryCall('legacy_direct', tool, call, ctx, timeoutMs);
}

/** 界面用参数摘要：取关键字段拼接，长度受控（内置工具给重点字段，其余整体 JSON） */
export function summarizeArgs(toolName: string, args: unknown): string {
  if (!args || typeof args !== 'object') return '';
  const record = args as Record<string, unknown>;
  if (toolName === 'current_time') return '当前时间';
  if (toolName === 'knowledge_search') return clipSummary(String(record.query ?? ''));
  if (toolName === 'fetch_webpage') return clipSummary(String(record.url ?? ''));
  if (toolName === 'screen_snapshot') {
    const scope = String(record.scope ?? 'fullscreen');
    if (scope !== 'region') return '全屏截图';
    const region = record.region as Record<string, unknown> | undefined;
    return region ? `区域截图 (${region.x}, ${region.y}) ${region.width}x${region.height}` : '区域截图';
  }
  return clipSummary(JSON.stringify(record));
}
