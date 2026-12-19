import type { ActionPolicyDecision, ActionRisk } from '@wbfm/shared/schemas';
import { clipApprovalSummary, redactApprovalSummary } from './approval-redaction';

/** v7.10 Task 2：桌面审批展示元数据（目标/动作/影响范围/有效期/不可撤回提示）。 */

export const DESKTOP_APPROVAL_TTL_MS = 120_000;
export const IRREVERSIBLE_DESKTOP_HINT =
  '该操作会向桌面或隔离浏览器发出输入，发出后不可撤回；请确认目标、参数与影响范围。';

const ACTION_LABELS: Record<string, string> = {
  mouse_move: '移动鼠标',
  mouse_click: '点击鼠标',
  mouse_scroll: '滚动滚轮',
  keyboard_type: '键盘输入文本',
  keyboard_press: '按下组合键',
  window_focus: '激活窗口',
  app_launch: '启动应用',
  browser_open: '打开网页',
  browser_click: '点击网页元素',
  browser_type: '网页输入文本',
  browser_close: '关闭隔离网页',
  FileSystem: '文件操作（Windows-MCP）',
  App: '应用操作（Windows-MCP）',
};

export interface DesktopGateTarget {
  targetId: string;
  generation: number;
  source?: string;
}

export interface DesktopApprovalMeta {
  argsSummary: string;
  actionSummary: string;
  targetSummary: string;
  scopeSummary: string;
  irreversibleHint: string | null;
  expiresAt: string;
  bindingArgs: Record<string, unknown>;
  actionBinding: {
    actionId: string;
    mode: string;
    risk: ActionRisk;
    targetId: string;
    targetGeneration: number;
    origin?: string;
    paths?: readonly string[];
  };
}

export function validateTargetInput(
  target: DesktopGateTarget | null | undefined,
): DesktopGateTarget | null | 'invalid' {
  if (target === undefined || target === null) return null;
  if (
    typeof target.targetId !== 'string' ||
    target.targetId.length === 0 ||
    typeof target.generation !== 'number' ||
    !Number.isSafeInteger(target.generation) ||
    target.generation < 0
  ) {
    return 'invalid';
  }
  if (
    target.source !== undefined &&
    (typeof target.source !== 'string' || target.source.length === 0)
  ) {
    return 'invalid';
  }
  return target;
}

export function deriveTargetId(
  toolName: string,
  args: Record<string, unknown>,
  origin?: string,
): string {
  if (toolName === 'window_focus') {
    const title = typeof args.title === 'string' ? args.title : undefined;
    const handle = typeof args.handle === 'string' ? args.handle : undefined;
    return `window:${handle ?? title ?? 'unknown'}`;
  }
  if (toolName === 'app_launch' || toolName === 'App') {
    const target = typeof args.target === 'string' ? args.target : String(args.mode ?? 'unknown');
    return `app:${target}`;
  }
  if (toolName.startsWith('browser_')) {
    const url = typeof args.url === 'string' ? args.url : undefined;
    const selector = typeof args.selector === 'string' ? args.selector : undefined;
    const text = typeof args.text === 'string' ? args.text : undefined;
    return `browser:${origin ?? url ?? selector ?? text ?? 'session'}`;
  }
  if (toolName === 'FileSystem') {
    const path =
      typeof args.path === 'string'
        ? args.path
        : typeof args.source === 'string'
          ? args.source
          : 'unknown';
    return `file:${path}`;
  }
  return `${toolName}:desktop`;
}

export function deriveTargetSource(toolName: string, server: string): string {
  if (toolName.startsWith('browser_')) return 'browser';
  if (toolName === 'window_focus') return 'window';
  if (toolName === 'FileSystem') return 'file';
  if (server === 'windows-mcp' || server === 'mcp:windows-mcp') return 'windows-mcp';
  return 'desktop';
}

function scopeFromArgs(toolName: string, args: Record<string, unknown>): string {
  if (toolName === 'window_focus') {
    const title = typeof args.title === 'string' ? args.title : undefined;
    const handle = typeof args.handle === 'string' ? args.handle : undefined;
    return `窗口：${handle ?? title ?? '未知'}`;
  }
  if (toolName === 'app_launch') {
    return `应用：${typeof args.target === 'string' ? args.target : '未知'}`;
  }
  if (toolName === 'mouse_click' || toolName === 'mouse_move') {
    return `坐标：(${String(args.x ?? '?')}, ${String(args.y ?? '?')})`;
  }
  if (toolName === 'keyboard_type') {
    return `输入 ${typeof args.text === 'string' ? args.text.length : 0} 个字符`;
  }
  if (toolName === 'browser_click' || toolName === 'browser_type') {
    const selector = typeof args.selector === 'string' ? args.selector : undefined;
    const text = typeof args.text === 'string' ? args.text : undefined;
    return `元素：${selector ?? text ?? '当前页面'}`;
  }
  return '';
}

export function buildApprovalMeta(input: {
  decision: ActionPolicyDecision;
  args: Record<string, unknown>;
  argsSummary: string;
  targetId: string;
  targetGeneration: number;
  targetSource: string;
  now: number;
}): DesktopApprovalMeta {
  const { decision, args, targetId, targetGeneration, targetSource } = input;
  const binding = decision.binding;
  const toolName = binding.toolName;
  const origin = binding.origin;
  const scopeParts: string[] = [];
  const pathText = binding.paths?.length
    ? `路径：${binding.paths.join('、')}`
    : binding.path ? `路径：${binding.path}` : '';
  if (pathText) scopeParts.push(pathText);
  if (origin) scopeParts.push(`Origin：${origin}`);
  const argScope = scopeFromArgs(toolName, args);
  if (argScope) scopeParts.push(argScope);
  const scopeSummary = scopeParts.length > 0
    ? clipApprovalSummary(scopeParts.join(' · '))
    : '影响范围：本次单次调用';
  const label = ACTION_LABELS[toolName] ?? binding.actionId;
  const actionSummary = clipApprovalSummary(
    `${label}（${binding.actionId} · mode=${binding.mode} · 风险 ${decision.risk}）`,
  );
  return {
    argsSummary: redactApprovalSummary(input.argsSummary),
    actionSummary,
    targetSummary: `目标 ${targetId}（第 ${targetGeneration} 代 · ${targetSource}）`,
    scopeSummary,
    irreversibleHint: decision.requiresExecutionChain ? IRREVERSIBLE_DESKTOP_HINT : null,
    expiresAt: new Date(input.now + DESKTOP_APPROVAL_TTL_MS).toISOString(),
    bindingArgs: args,
    actionBinding: {
      actionId: binding.actionId,
      mode: binding.mode,
      risk: decision.risk,
      targetId,
      targetGeneration,
      ...(origin !== undefined ? { origin } : {}),
      ...(binding.paths !== undefined ? { paths: binding.paths } : {}),
    },
  };
}
