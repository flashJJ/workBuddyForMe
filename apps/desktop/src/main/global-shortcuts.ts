/**
 * 全局快捷键接线（v1.1 T2.4 从 main/index.ts 抽出）。
 * 注销仍由 index.ts 的 will-quit 统一 globalShortcut.unregisterAll()。
 *
 * UX-06（v7.70）：系统级全局热键只保留 Ctrl+Alt+Esc 急停。
 * Ctrl+K（命令面板）与 Ctrl+/（快捷键浮层）改由渲染层窗口内 keydown 处理，
 * 不再注册为 OS 级全局热键——避免在后台抢占其他应用的焦点；窗口未聚焦时自然不生效。
 */
import { globalShortcut } from 'electron';
import { DEV_SERVER_URL } from './config';
import type { ManagedServer } from './server-manager';

export interface GlobalShortcutStatus {
  /** 急停热键 Ctrl+Alt+Esc 是否注册成功（被其他应用占用时为 false） */
  emergencyStop: boolean;
}

/**
 * 注册系统级全局快捷键（仅 Ctrl+Alt+Esc 急停）：触发即调 web server 的
 * POST /api/tasks/stop-all 中断全部活跃桌面任务。
 * - 打包态：经 managedServer.url + token 走鉴权通道
 * - 开发态：直连 DEV_SERVER_URL；dev server 未启动时静默忽略
 * 返回注册结果，供快捷键浮层提示热键冲突（被其他应用占用）。
 */
export function registerGlobalShortcuts(deps: {
  getManagedServer: () => ManagedServer | null;
  /** v7.8 Task 6：急停本地联动（停止漫游与待执行输入队列；任务经 HTTP stop-all 停止） */
  onEmergencyStop?: () => void;
}): GlobalShortcutStatus {
  const emergencyRegistered = globalShortcut.register('CommandOrControl+Alt+Escape', () => {
    try {
      deps.onEmergencyStop?.();
    } catch (error) {
      console.error('[wbfm] 急停本地联动失败:', error);
    }
    void triggerEmergencyStop(deps.getManagedServer).catch((error) => {
      console.error('[wbfm] 急停热键调用失败:', error);
    });
  });
  if (!emergencyRegistered) {
    console.error('[wbfm] 急停热键 Ctrl+Alt+Esc 注册失败（可能被其他应用占用）');
  }
  return { emergencyStop: emergencyRegistered };
}

/**
 * 急停 HTTP 调用：POST /api/tasks/stop-all。
 * 打包态用 managedServer.url+token；开发态回落 DEV_SERVER_URL，无 token。
 * dev server 未启动时 fetch 会失败，仅记录不阻断（急停是兜底动作，无任务时也安全）。
 * v7.71 U5-2：导出供关窗/舞台互斥停止入口复用同一 HTTP 根路径（非阻塞）。
 */
export async function requestServerStopAll(
  managedServer: ManagedServer | null,
  source?: string,
): Promise<{ stopped: number } | null> {
  const url = managedServer?.url ?? DEV_SERVER_URL;
  const headers: Record<string, string> = {};
  if (managedServer) headers['x-wbfm-token'] = managedServer.token;
  let requestBody: string | undefined;
  if (source) {
    headers['content-type'] = 'application/json';
    requestBody = JSON.stringify({ source });
  }
  try {
    const res = await fetch(`${url}/api/tasks/stop-all`, {
      method: 'POST',
      headers,
      ...(requestBody !== undefined ? { body: requestBody } : {}),
    });
    if (!res.ok) {
      console.error(`[wbfm] 急停 stop-all 返回 ${res.status}`);
      return null;
    }
    const body = (await res.json().catch(() => ({}))) as { data?: { stopped?: number } };
    const stopped = body?.data?.stopped ?? 0;
    console.error(`[wbfm] 急停完成，中断任务数=${stopped}`);
    return { stopped };
  } catch (error) {
    // 开发态 dev server 未启动时属正常情况，仅记录
    if (managedServer) console.error('[wbfm] 急停 HTTP 调用失败:', error);
    return null;
  }
}

async function triggerEmergencyStop(getManagedServer: () => ManagedServer | null): Promise<void> {
  await requestServerStopAll(getManagedServer());
}
