/**
 * v0.7 桌面能力控制通道启动接线（v1.1 T2.4 从 main/index.ts 抽出，逻辑零改动）：
 * dev/prod 均启动（web server 侧经发现文件定位）。启动失败仅降级（computer 工具
 * 不可用），不阻断应用启动；返回的句柄负责退出期回收（指示圈/发现文件/通道服务）。
 */
import { clipboard, screen, type BrowserWindow } from 'electron';
import path from 'node:path';
import { resolveComputerChannelFile } from '../config';
import {
  removeChannelDiscovery,
  startComputerChannel,
  writeChannelDiscovery,
  type ComputerChannel,
  type ComputerChannelHandlers,
} from './control-channel';
import { captureScreenSnapshot } from './screen';
import { DisplayGeometryRegistry, adaptUiaElements, adaptWindows } from './display';
import { clickAtPoint, createNutInputBackend } from './input';
import { createInputOperationQueue } from './control';
import { listUiaElements } from './uia';
import {
  fillMissingWindowProcessNames,
  focusWindow,
  launchApp,
  listWindows,
  listWindowsResilient,
  resolveProcessNameWithFallback,
} from './windows';
import { createSandboxPowerShellRunner } from './powershell/ps-sandbox';
import { createPowerShellRunner } from './ps';
import { createClickOverlay, type ClickOverlay } from './overlay';
import { createBrowserSessionManager } from '../browser/browser-session';
import { createPetChannelHandlers, type PetCommandTarget } from '../pet/mcp/pet-channel';
import { getDesktopInternalControlToken } from './internal';
import { createPetEndpointAuth, resolvePetEndpointsFile } from '../pet/mcp/pet-token';
import { createDesktopApproachReobserver } from '../pet/approach/approach-desktop-reobserve';
import type { ApproachReobserveFn } from '../pet/approach/approach-reobserve';
import type { UiaListArgs, UiaListResponse, WindowListResponse } from '@wbfm/shared/schemas';
import type { DesktopWriteChannelPolicy } from './control/write-guard';
import type { ObservationForegroundProbe, ObservationRect } from '../observation/contracts';
import { selectDisplayForForeground } from '../observation/context';

export interface ComputerControl {
  /** 通道服务；启动失败降级时为 null（决定退出期是否需要异步回收） */
  readonly channel: ComputerChannel | null;
  /** 同步回收：点击指示圈窗口 + 通道发现文件 */
  shutdownSync(): void;
  /** 完整回收：shutdownSync 后再关闭通道服务 */
  close(): Promise<void>;
  /** v7.8 Task 6：全局急停停止待执行输入队列（已发出的输入不可撤回） */
  emergencyStopInputs(): number;
  /** v7.67 M2：观察用只读前台探针（仅进程名+物理矩形，不返回窗口标题/路径） */
  probeForeground(): Promise<ObservationForegroundProbe | null>;
  /** v7.67 M2：点击指示圈当前可见 bounds（DIP，观察采集遮罩用） */
  getOverlayMaskRects(): ObservationRect[];
  /** v7.67 M2：共享显示几何快照（观察采集换算目标显示器） */
  readDisplayGeometry(): import('@wbfm/shared/schemas').DisplayGeometrySnapshot;
}

export async function startComputerControl(deps: {
  userDataDir: string;
  isPackaged: boolean;
  /** v7.10 R1-2：内部清理路由双凭证之一（仅 main 闭包传入） */
  internalToken?: string;
  /** v7.10 Task 0（TR-0.7）：启动矩阵策略（缺省写路由 403 disabled） */
  writeChannelPolicy?: DesktopWriteChannelPolicy;
  getMainWindow: () => BrowserWindow | null;
  /** v5.7 Pet MCP：桌面端命令入口；未注入时 /pet/* 仍可鉴权但返回不可用 */
  getPetManager?: () => (PetCommandTarget & {
    setApproachReobserveTarget?(reobserve: ApproachReobserveFn | null): void;
  }) | null;
  /** 共享同一显示几何 registry 给 pet 空间上下文；只读，不启动轮询。 */
  onGeometryReady?: (read: () => import('@wbfm/shared/schemas').DisplayGeometrySnapshot) => void;
  /** v7.7：显示几何刷新通知（供 pet 清理外部注意力目标）；退出期随 registry 释放。 */
  onGeometryChange?: (subscribe: (listener: () => void) => () => void) => void;
}): Promise<ComputerControl> {
  const inputQueue = createInputOperationQueue();
  // v7.10 Task 5：最近一次授权写的 leaseUntil，作为输入队列 deadline（与 redeem allow 的 1000ms 租约一致）
  let activeLeaseDeadline: number | undefined;
  const leaseOptions = () =>
    activeLeaseDeadline !== undefined ? { deadline: activeLeaseDeadline } : undefined;
  let overlay: ClickOverlay | null = null;
  let channel: ComputerChannel | null = null;
  let discoveryFile: string | null = null;
  let probeForeground: () => Promise<ObservationForegroundProbe | null> = async () => null;
  const displayGeometry = new DisplayGeometryRegistry();
  const browserSessions = createBrowserSessionManager({
    getGeometry: () => displayGeometry.getSnapshot(),
  });
  deps.onGeometryReady?.(() => displayGeometry.getSnapshot());
  deps.onGeometryChange?.((listener) => displayGeometry.subscribe(listener));

  const shutdownSync = (): void => {
    displayGeometry.dispose();
    browserSessions.closeAll();
    overlay?.close();
    overlay = null;
    if (discoveryFile) {
      removeChannelDiscovery(discoveryFile);
      discoveryFile = null;
    }
  };

  try {
    const input = createNutInputBackend({
      setClipboard: async (text) => {
        await clipboard.writeText(text);
      },
    });
    overlay = createClickOverlay();
    // v5.2 M4：桌面控制 PowerShell 优先走沙箱；宿主不可用时回落直连（M5 策略收紧）
    const psRunner =
      createSandboxPowerShellRunner({ isPackaged: deps.isPackaged }) ?? createPowerShellRunner();
    const directPsRunner = createPowerShellRunner();
    probeForeground = async () => {
      try {
        const geometry = displayGeometry.getSnapshot();
        const result = await listWindows({ runner: psRunner });
        const fg = result.windows.find((item) => item.isForeground);
        if (!fg) return null;
        const processName = await resolveProcessNameWithFallback(
          fg.processName,
          fg.processId,
          directPsRunner,
        );
        const cursor = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
        const cursorDisplay = geometry.displays.find((item) => item.displayId === String(cursor.id)) ?? null;
        // 多显示器：前台全屏判定按窗口所在显示器边界，不能用鼠标所在显示器替代
        const display = selectDisplayForForeground(geometry.displays, fg.rect, cursorDisplay);
        if (!display) return null;
        return {
          processName,
          rect: fg.rect,
          workAreaPhysical: display.workAreaPhysical,
          boundsPhysical: display.boundsPhysical,
        };
      } catch {
        return null;
      }
    };
    // v5.7 Pet MCP：独立 Bearer + 审计目录（与端点文件同根）
    const petEndpointsFile = resolvePetEndpointsFile(deps.userDataDir, deps.isPackaged);
    const petAuth = createPetEndpointAuth({ filePath: petEndpointsFile });
    const petHandlers = createPetChannelHandlers({
      getManager: () => deps.getPetManager?.() ?? null,
      auditDir: path.join(path.dirname(petEndpointsFile), 'logs'),
      onLocalStop: () => { inputQueue.emergencyStop(); },
    });
    const readWindowList = async (): Promise<WindowListResponse> => {
      const geometry = displayGeometry.getSnapshot();
      const result = await listWindowsResilient(psRunner, directPsRunner);
      // 沙箱 PowerShell 看不到外层进程名：回填空 processName，保证进程名校验（app_launch 复核）可用
      const withProcessNames = await fillMissingWindowProcessNames(result.windows, directPsRunner);
      return {
        ...result,
        windows: adaptWindows(withProcessNames, geometry.displays, geometry.geometryVersion, geometry.observedAt),
      };
    };
    const readUiaList = async (a: UiaListArgs): Promise<UiaListResponse> => {
      const geometry = displayGeometry.getSnapshot();
      const result = await listUiaElements(a, { runner: psRunner });
      return {
        ...result,
        elements: adaptUiaElements(result.elements, geometry.displays, geometry.geometryVersion, geometry.observedAt),
      };
    };
    // v7.9 Task 5/6 P2：approach 到达/出行前只读复核复用既有 /windows/list + /uia/list 能力
    deps.getPetManager?.()?.setApproachReobserveTarget?.(
      createDesktopApproachReobserver({ windowList: readWindowList, uiaList: readUiaList }),
    );
    const handlers: ComputerChannelHandlers = {
      // 截图前最小化主窗口，避免把 WorkBuddyForMe 自身截进画面干扰模型定位
      snapshot: async (args) => {
        const win = deps.getMainWindow();
        const wasVisible = win?.isVisible() ?? false;
        const wasMinimized = win?.isMinimized() ?? false;
        if (win && wasVisible && !wasMinimized) {
          win.minimize();
          await new Promise((r) => setTimeout(r, 350));
        }
        try {
          return await captureScreenSnapshot(args, displayGeometry);
        } finally {
          if (win && wasVisible && !wasMinimized) {
            win.restore();
            win.focus();
          }
        }
      },
      displaysList: async () => displayGeometry.getSnapshot(),
      mouseMove: async ({ x, y }) => {
        await inputQueue.enqueue((signal) => input.moveMouse(x, y, signal), leaseOptions());
        return { ok: true as const };
      },
      mouseClick: async ({ x, y, button, double }) => {
        await inputQueue.enqueue(
          (signal) => clickAtPoint(input, { x, y }, button, double, signal, (px, py) => overlay?.showClick(px, py)),
          leaseOptions(),
        );
        return { ok: true as const };
      },
      mouseScroll: async ({ dx, dy }) => {
        await inputQueue.enqueue((signal) => input.scroll(dx, dy, signal), leaseOptions());
        return { ok: true as const };
      },
      mousePosition: () => input.getMousePosition(),
      keyboardType: async ({ text }) => {
        await inputQueue.enqueue((signal) => input.typeText(text, signal), leaseOptions());
        return { ok: true as const };
      },
      keyboardPress: async ({ keys }) => {
        await inputQueue.enqueue((signal) => input.pressKeys(keys, signal), leaseOptions());
        return { ok: true as const };
      },
      windowList: readWindowList,
      windowFocus: async (a) => (await focusWindow(a, { runner: psRunner }), { ok: true as const }),
      appLaunch: async (a) => (await launchApp(a), { ok: true as const }),
      uiaList: readUiaList,
      // v2.13 M5：隔离网页（每个 runId 独立临时 session；closeAll 由 shutdownSync 回收）
      browserOpen: (a) => browserSessions.open(a),
      browserRead: (a) => browserSessions.read(a),
      browserSnapshot: (a) => browserSessions.snapshot(a),
      browserObserve: (a) => browserSessions.observe(a),
      browserClick: (a) => browserSessions.click(a),
      browserType: (a) => browserSessions.type(a),
      browserClose: (a) => browserSessions.close(a.runId),
      petStatus: petHandlers.petStatus,
      petCommand: petHandlers.petCommand,
    };
    channel = await startComputerChannel({
      handlers,
      pet: petAuth,
      internalToken: deps.internalToken ?? getDesktopInternalControlToken(),
      // v7.10 R1-4：仅回收指定 runId 隔离会话，不触碰 input/click/type
      internalCloseBrowserSession: async (runId) => {
        await browserSessions.close(runId);
      },
      writeChannelPolicy: deps.writeChannelPolicy,
      localStopEpoch: () => inputQueue.currentStopEpoch(),
      onWriteLease: (leaseUntil) => {
        activeLeaseDeadline = leaseUntil;
      },
    });
    discoveryFile = resolveComputerChannelFile(deps.userDataDir, deps.isPackaged);
    writeChannelDiscovery(discoveryFile, {
      version: 1,
      url: channel.url,
      token: channel.token,
      pid: process.pid,
      startedAt: new Date().toISOString(),
    });
    console.error('[wbfm] 控制通道就绪:', channel.url);
  } catch (error) {
    // 与历史行为一致：通道/发现文件句柄置空，指示圈保留到退出期 shutdownSync 回收
    channel = null;
    discoveryFile = null;
    console.error('[wbfm] 控制通道启动失败（屏幕感知不可用）:', error);
  }

  return {
    get channel() {
      return channel;
    },
    shutdownSync,
    async close() {
      const active = channel;
      inputQueue.emergencyStop();
      shutdownSync();
      channel = null;
      await active?.close();
    },
    emergencyStopInputs() {
      return inputQueue.emergencyStop();
    },
    probeForeground: () => probeForeground(),
    getOverlayMaskRects() {
      const bounds = overlay?.getBounds();
      return bounds ? [bounds] : [];
    },
    readDisplayGeometry: () => displayGeometry.getSnapshot(),
  };
}
