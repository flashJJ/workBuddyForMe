/** 记忆工作区工具辅助（批次 22 从 memory-tools.ts 外提，守 260 行预警） */
import { MEMORY_WORKSPACE_MAX_TOOL_OUTPUT_BYTES } from '@wbfm/shared/constants';
import { ToolArgError, type ToolContext, type ToolResult } from '../types';

export function bridge(ctx: ToolContext) {
  if (!ctx.memoryWorkspace) {
    throw new ToolArgError('记忆工作区未启用');
  }
  return ctx.memoryWorkspace;
}

export function ok(output: string, summary: string): ToolResult {
  return { ok: true, output: clip(output), summary };
}

export function fail(message: string): ToolResult {
  return { ok: false, output: message, summary: message };
}

function clip(text: string): string {
  if (Buffer.byteLength(text, 'utf8') <= MEMORY_WORKSPACE_MAX_TOOL_OUTPUT_BYTES) return text;
  return `${Buffer.from(text, 'utf8').subarray(0, MEMORY_WORKSPACE_MAX_TOOL_OUTPUT_BYTES).toString('utf8')}\n…（输出已截断，请用 memory_read 分段读取）`;
}

export function str(raw: unknown, key: string): string {
  if (!raw || typeof raw !== 'object') throw new ToolArgError('参数必须是对象');
  const value = (raw as Record<string, unknown>)[key];
  if (typeof value !== 'string' || !value.trim()) throw new ToolArgError(`缺少参数 ${key}`);
  return value;
}

export function num(raw: unknown, key: string): number | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const value = (raw as Record<string, unknown>)[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}
