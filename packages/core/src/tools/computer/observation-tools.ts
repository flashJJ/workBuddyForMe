import { z } from 'zod';
import { summarizeSpatialTarget } from '@wbfm/shared/schemas';
import type { DesktopObservationQuery, WindowUiaObservationProvider } from '../../computer/observation-provider';
import type { DesktopObservedTargetBinding } from '../../computer/browser-observation/types';
import {
  getSharedApproachTargetRefStore,
  type ApproachTargetRefStore,
} from '../../pet/approach-target-refs';
import type { Tool, ToolResult } from '../types';
import { ToolArgError } from '../types';

const areaSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().finite().positive(),
  height: z.number().finite().positive(),
  space: z.enum(['dipGlobal', 'physicalGlobal']),
  displayId: z.string().trim().min(1).max(160).optional(),
  geometryVersion: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
}).strict();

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
  area: areaSchema.optional(),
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
export function createDesktopObserveTool(
  provider: WindowUiaObservationProvider,
  targetRefs?: Pick<ApproachTargetRefStore, 'issue'> | null,
): Tool {
  const refs = targetRefs === undefined ? getSharedApproachTargetRefStore(provider.registry) : targetRefs;
  return {
    name: 'desktop_observe',
    description:
      '只读观察桌面窗口或指定窗口的 UIA 元素（返回只读状态、矩形与脱敏摘要，actionable 恒为 false）。' +
      '支持按名称/类型/区域（area，与 spatialRect 同坐标空间相交）筛选；同名多义按确定性顺序返回候选并要求确认。' +
      '唯一观察会在输出中附带一次性 targetRef，可传给 pet_approach（不填坐标）；' +
      '不激活窗口、不点击、不输入、不启动应用；自绘 UI/离屏/虚拟化/权限不足返回 unavailable，' +
      '元素级遮挡或非前台降为 unverified；多义/无身份/坐标不可验证时要求确认或返回不可用。',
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
        area: {
          type: 'object',
          description:
            '可选区域筛选：仅匹配存在且同坐标空间、同 displayId/geometryVersion（如提供）并与该矩形相交的 spatialRect' +
            '（window 按窗口 spatialRect，uia-element 按元素 spatialRect；width/height 必须为正数；不匹配则 outside-area）',
          properties: {
            x: { type: 'number' },
            y: { type: 'number' },
            width: { type: 'number', description: '宽度（>0）' },
            height: { type: 'number', description: '高度（>0）' },
            space: { type: 'string', enum: ['dipGlobal', 'physicalGlobal'] },
            displayId: { type: 'string', description: '可选显示器 ID（精确匹配）' },
            geometryVersion: { type: 'integer', minimum: 0, description: '可选显示几何版本（精确匹配）' },
          },
          required: ['x', 'y', 'width', 'height', 'space'],
          additionalProperties: false,
        },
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
            ...(data.area ? { area: data.area } : {}),
          }
        : {
            kind: 'uia-element',
            ...(data.targetId ? { targetId: data.targetId } : {}),
            ...(data.windowHandle ? { windowHandle: data.windowHandle } : {}),
            ...(data.windowTitleQuery ? { windowTitleQuery: data.windowTitleQuery } : {}),
            ...(data.name ? { name: data.name } : {}),
            ...(data.controlType ? { controlType: data.controlType } : {}),
            ...(data.maxNodes ? { maxNodes: data.maxNodes } : {}),
            ...(data.area ? { area: data.area } : {}),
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
        const issued = refs ? refs.issue(result.target, result.meta) : null;
        const identity = result.target.providerIdentity;
        const binding: DesktopObservedTargetBinding = {
          target: result.target,
          ...(result.meta?.label ? { label: result.meta.label } : {}),
          ...(result.meta?.role ? { role: result.meta.role } : {}),
          ...(identity.provider === 'uia'
            ? { windowHandle: identity.windowHandle, uiaPath: identity.uiaPath }
            : {}),
        };
        return {
          ok: true,
          output:
            `只读观察成功：${summary.kind}（${summary.verificationState}，actionable=false）；` +
            `矩形 ${rect}；显示几何 v${summary.geometryVersion ?? '?'}；摘要 ${summary.digest}；` +
            `过期于 ${summary.expiresAt}。` +
            (issued ? `接近引用 targetRef=${issued.ref}（一次性，供 pet_approach 使用；不提供坐标）。` : ''),
          summary: `只读观察 ${summary.kind}（${summary.verificationState}）`,
          desktopObservation: { targets: [binding] },
        };
      }
      if (result.status === 'needs_confirmation') {
        const lines = result.candidates.map((item, index) =>
          `${index + 1}. ${item.label || '(无标题)'}` +
          `（${item.detail}${item.foreground ? '，前台' : ''}，置信度 ${item.confidence.toFixed(2)}）`);
        return {
          ok: true,
          output: `需要用户确认（${result.reason}，actionable=false）：\n${lines.join('\n')}`,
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
