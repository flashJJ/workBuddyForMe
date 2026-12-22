import { activateWindow } from './native-window';
import type { PackagedWorkbench } from './packaged-harness';

export function desktopAction(step: { resultJson: string } | undefined): Record<string, unknown> {
  if (!step) throw new Error('未找到目标步骤');
  return (JSON.parse(step.resultJson) as { desktopAction: Record<string, unknown> }).desktopAction;
}

export interface WindowRow {
  handle: string;
  title: string;
  isForeground: boolean;
  isMinimized?: boolean;
  rect: { x: number; y: number; width: number; height: number };
}

export interface DisplayRow {
  displayId: string;
  boundsPhysical: { x: number; y: number; width: number; height: number };
  scaleFactor: number;
}

export async function listDisplays(wb: PackagedWorkbench): Promise<DisplayRow[]> {
  const res = await wb.channelPost('/displays/list', {});
  return (res.json as { displays: DisplayRow[] }).displays;
}

export async function listWindows(wb: PackagedWorkbench): Promise<WindowRow[]> {
  const res = await wb.channelPost('/windows/list', {});
  return (res.json as { windows: WindowRow[] }).windows;
}

export async function waitWindows(wb: PackagedWorkbench,
  predicate: (rows: WindowRow[]) => boolean,
  timeoutMs = 6_000,
): Promise<WindowRow[]> {
  const deadline = Date.now() + timeoutMs;
  let rows: WindowRow[] = [];
  while (Date.now() < deadline) {
    rows = await listWindows(wb);
    if (predicate(rows)) return rows;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  return rows;
}

/** 观察步截图会恢复并聚焦主窗口；在 planner 返回 desktop_observe 决策前重新把目标窗口置前 */
export async function focusTargetForeground(wb: PackagedWorkbench, handle: string, targetTitle: string): Promise<void> {
  for (let attempt = 0; attempt < 12; attempt += 1) {
    await activateWindow(handle);
    await new Promise((resolve) => setTimeout(resolve, 250));
    const row = (await listWindows(wb)).find((item) => item.title.includes(targetTitle));
    if (row?.isForeground && row.isMinimized !== true) return;
  }
  throw new Error(`目标窗口未在前台：${targetTitle}`);
}
