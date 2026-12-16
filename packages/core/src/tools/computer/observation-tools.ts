import { z } from 'zod';
import { summarizeSpatialTarget } from '@wbfm/shared/schemas';
import type { DesktopObservationQuery, WindowUiaObservationProvider } from '../../computer/observation-provider';
import type { Tool, ToolResult } from '../types';
import { ToolArgError } from '../types';

const argsSchema = z.object({
  target: z.enum(['window', 'uia-element']),
  targetId: z.string().trim().min(1).max(160).optional(),
  titleQuery: z.string().trim().min(1).max(200).optional(),
  windowHandle: z.string().trim().min(1).max(32).optional(),
  windowTitleQuery: z.string().trim().min(1).max(200).optional(),
  name: z.string().trim().min(1).max(120).optional(),
  controlType: z.string().trim().min(1).max(40).optional(),
  maxNodes: z.number().int().min(1).max(500).optional(),
  ttlMs: z.number().int().min(100).max(60_000).optional(),
}).strict().superRefine((value, ctx) => {
  if (value.target === 'window' && !value.titleQuery) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom, path: ['titleQuery'], message: 'window 观察需要 titleQuery 标题子串',
    });
  }
  if (value.target === 'uia-element' && !value.windowHandle && !value.windowTitleQuery) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom, path: ['windowHandle'],
      message: 'uia-element 观察需要 windowHandle 或 windowTitleQuery',
    });
  }
});

function argError(error: z.ZodError): ToolArgError {
  return new ToolArgError(error.issues.map((issue) => issue.message).join('；'));
}

/** v7.9 Task 2：窗口/UIA 只读观察工具入口；仅观察，不激活窗口、不点击、不输入。 */
export function createDesktopObserveTool(provider: WindowUiaObservationProvider): Tool {
  return {
    name: 'desktop_observe',
    description:
      '只读观察桌面窗口或指定窗口的 UIA 元素（返回只读状态、矩形与脱敏摘要，actionable 恒为 false）。' +
      '不激活窗口、不点击、不输入、不启动应用；多义/无身份/坐标不可验证时要求确认或返回不可用。',
    permission: 'read',
    parameters: {
      type: 'object',
      properties: {
        target: { type: 'string', enum: ['window', 'uia-element'] },
        targetId: { type: 'string', description: '可选稳定目标 ID（用于重新观察递增代际）' },
        titleQuery: { type: 'string', description: 'window：窗口标题子串' },
        windowHandle: { type: 'string', description: 'uia-element：目标窗口精确 HWND' },
        windowTitleQuery: { type: 'string', description: 'uia-element：用于消歧的窗口标题子串' },
        name: { type: 'string', description: 'uia-element：元素名称（精确，忽略大小写）' },
        controlType: { type: 'string', description: 'uia-element：控件类型（如 Button / Edit）' },
        maxNodes: { type: 'integer', minimum: 1, maximum: 500 },
        ttlMs: { type: 'integer', minimum: 100, maximum: 60000 },
      },
      required: ['target'],
      additionalProperties: false,
    },
    async run(rawArgs, ctx): Promise<ToolResult> {
      const parsed = argsSchema.safeParse(rawArgs);
      if (!parsed.success) throw argError(parsed.error);
      const data = parsed.data;
      const query: DesktopObservationQuery = data.target === 'window'
        ? {
            kind: 'window', titleQuery: data.titleQuery!,
            ...(data.targetId ? { targetId: data.targetId } : {}),
          }
        : {
            kind: 'uia-element',
            ...(data.targetId ? { targetId: data.targetId } : {}),
            ...(data.windowHandle ? { windowHandle: data.windowHandle } : {}),
            ...(data.windowTitleQuery ? { windowTitleQuery: data.windowTitleQuery } : {}),
            ...(data.name ? { name: data.name } : {}),
            ...(data.controlType ? { controlType: data.controlType } : {}),
            ...(data.maxNodes ? { maxNodes: data.maxNodes } : {}),
          };
      const result = await provider.observe(query, {
        mode: 'user_once',
        ...(data.ttlMs ? { ttlMs: data.ttlMs } : {}),
        signal: ctx.signal,
      });
      if (result.status === 'unique') {
        const summary = summarizeSpatialTarget(result.target);
        const rect = summary.rect
          ? `${summary.rect.x},${summary.rect.y},${summary.rect.width}x${summary.rect.height}`
          : '无';
        return {
          ok: true,
          output:
            `只读观察成功：${summary.kind}（${summary.verificationState}，actionable=false）；` +
            `矩形 ${rect}；显示几何 v${summary.geometryVersion ?? '?'}；摘要 ${summary.digest}；` +
            `过期于 ${summary.expiresAt}。`,
          summary: `只读观察 ${summary.kind}（${summary.verificationState}）`,
        };
      }
      if (result.status === 'needs_confirmation') {
        const lines = result.candidates.map((item, index) =>
          `${index + 1}. ${item.label || '(无标题)'}（${item.detail}${item.foreground ? '，前台' : ''}）`);
        return {
          ok: true,
          output: `需要用户确认（${result.reason}）：\n${lines.join('\n')}`,
          summary: '只读观察需要消歧确认',
        };
      }
      return {
        ok: true,
        output: `只读观察不可用：${result.reason}`,
        summary: `只读观察不可用（${result.reason}）`,
      };
    },
  };
}
