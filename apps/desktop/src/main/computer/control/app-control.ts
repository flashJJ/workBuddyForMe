import { app, type BrowserWindow } from 'electron';
import { DEV_SERVER_URL } from '../../config';
import { startComputerControl, type ComputerControl } from '../control-bootstrap';
import type { PetManager } from '../../pet/pet-manager';
import type { DesktopWriteChannelPolicy } from './write-guard';
import { resolveManagedWritePolicy } from './write-channel-bootstrap';
import { getDesktopInternalControlToken } from '../internal';
import { startObservationBootstrap } from '../../observation/observation-bootstrap';

/** 应用 composition root：computer control 与 pet 共用只读 display registry。 */
export async function startAppComputerControl(input: {
  isPackaged: boolean;
  getMainWindow: () => BrowserWindow | null;
  getPetManager: () => PetManager | null;
  /** v7.10 Task 4：打包/托管核心地址（仅托管服务已启动时传入）；dev 为 null */
  managedCoreUrl?: string | null;
  writeChannelPolicy?: DesktopWriteChannelPolicy;
}): Promise<ComputerControl> {
  const fallbackPolicy: DesktopWriteChannelPolicy = input.writeChannelPolicy ?? { state: 'disabled' };
  const writeChannelPolicy = resolveManagedWritePolicy({
    defaultApp: !input.isPackaged,
    managedCoreUrl: input.managedCoreUrl ?? null,
    internalTokenAvailable: getDesktopInternalControlToken().length >= 32,
    fallback: fallbackPolicy,
  });
  const control = await startComputerControl({
    userDataDir: app.getPath('userData'),
    isPackaged: input.isPackaged,
    getMainWindow: input.getMainWindow,
    getPetManager: input.getPetManager,
    writeChannelPolicy,
    onGeometryReady: (reader) => input.getPetManager()?.setDisplayGeometryReader(reader),
    onGeometryChange: (subscribe) => input.getPetManager()?.setDisplayGeometrySubscriber(subscribe),
  });
  // v7.67 M2：观察运行时（默认关闭；由渲染层按设置武装），随 computer control 一起退出回收
  const observation = startObservationBootstrap({
    getMainWindow: input.getMainWindow,
    getPetManager: input.getPetManager,
    control,
    coreUrl: input.managedCoreUrl ?? DEV_SERVER_URL,
    internalToken: getDesktopInternalControlToken(),
  });
  return {
    get channel() {
      return control.channel;
    },
    shutdownSync() {
      observation.dispose();
      control.shutdownSync();
    },
    async close() {
      observation.dispose();
      await control.close();
    },
    emergencyStopInputs: () => control.emergencyStopInputs(),
    probeForeground: () => control.probeForeground(),
    getOverlayMaskRects: () => control.getOverlayMaskRects(),
    readDisplayGeometry: () => control.readDisplayGeometry(),
  };
}
