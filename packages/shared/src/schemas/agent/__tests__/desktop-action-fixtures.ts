/**
 * v7.22：desktop-action 测试共享夹具（从 desktop-action.test.ts 抽出，避免新增 agent 目录直接文件）。
 */
import { createHash } from 'node:crypto';
import { expect } from 'vitest';
import {
  normalizeDesktopAction,
  type DesktopTrustedContext,
  type NormalizedDesktopAction,
} from '../desktop-action';

export const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

export const BROWSER_TOOLS = [
  'browser_open', 'browser_read', 'browser_snapshot', 'browser_observe', 'browser_click', 'browser_type', 'browser_close',
] as const;

export const MINIMAL_VALID: Record<string, Record<string, unknown>> = {
  screen_snapshot: {}, window_list: {}, uia_list: {}, mouse_move: { x: 1, y: 2 }, mouse_click: { x: 1, y: 2 },
  mouse_scroll: {}, keyboard_type: { text: 'a' }, keyboard_press: { keys: ['enter'] }, window_focus: { title: 'w' },
  app_launch: { target: 'notepad' }, browser_open: { url: 'https://example.com' }, browser_read: {},
  browser_snapshot: {}, browser_observe: {}, browser_click: { selector: '#a' },
  browser_type: { selector: '#a', value: 'v' }, browser_close: {},
};

export const ctxFor = (tool: string): DesktopTrustedContext | null =>
  (BROWSER_TOOLS.includes(tool as never) ? { runId: 'r1' } : null);

export function ok(toolName: string, rawArgs: unknown, trustedContext?: DesktopTrustedContext | null): NormalizedDesktopAction {
  const result = normalizeDesktopAction(toolName, rawArgs, trustedContext);
  if (!result.ok) throw new Error(`期望成功但失败：${result.errorCode} ${result.message}`);
  return result;
}

export function failResult(toolName: string, rawArgs: unknown, trustedContext?: DesktopTrustedContext | null) {
  const result = normalizeDesktopAction(toolName, rawArgs, trustedContext);
  if (result.ok) throw new Error(`期望失败但成功：${toolName} ${String(rawArgs)}`);
  expect(result.message.length).toBeGreaterThan(0);
  expect('normalized' in result).toBe(false);
  return result;
}

export const expectFail = (tool: string, raw: unknown, code: string, ctx?: DesktopTrustedContext | null): void => {
  expect(failResult(tool, raw, ctx).errorCode).toBe(code);
};
