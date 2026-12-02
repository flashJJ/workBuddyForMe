import { TOOL_TIMEOUT_MS } from '@wbfm/shared/constants';
import type { Tool, ToolContext, ToolResult } from './types';
import { ToolArgError } from './types';
import { maybeSpillOutput } from './spill';

const SUMMARY_MAX_LENGTH = 120;

/** 界面摘要统一裁剪，避免超长结果撑爆工具卡片 */
export function clipSummary(text: string): string {
  const compact = text.replace(/\s+/g, ' ').trim();
  return compact.length > SUMMARY_MAX_LENGTH ? `${compact.slice(0, SUMMARY_MAX_LENGTH)}…` : compact;
}

/**
 * 执行一次工具调用：
 * - 参数错误/执行异常均归一为 ok:false 文本（回灌模型，允许其自我纠正）；
 * - 单工具超时（默认 15s）与用户中断信号联动；
 * - 未知工具名由编排器处理，不进本函数。
 */
export async function executeToolCall(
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

/** 便捷入口：直接接收上游 ToolCall，参数解析失败也归一为 ok:false 结果 */
export async function executeCall(
  tool: Tool,
  call: { function: { arguments: string } },
  ctx: ToolContext,
  timeoutMs?: number,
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
  return executeToolCall(tool, args, ctx, timeoutMs);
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
