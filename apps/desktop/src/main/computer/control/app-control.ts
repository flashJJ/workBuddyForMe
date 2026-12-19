import { app, type BrowserWindow } from 'electron';
import { startComputerControl, type ComputerControl } from '../control-bootstrap';
import type { PetManager } from '../../pet/pet-manager';
import type { DesktopWriteChannelPolicy } from './write-guard';
import { resolveManagedWritePolicy } from './write-channel-bootstrap';
import { getDesktopInternalControlToken } from '../internal';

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
  return startComputerControl({
    userDataDir: app.getPath('userData'),
    isPackaged: input.isPackaged,
    getMainWindow: input.getMainWindow,
    getPetManager: input.getPetManager,
    writeChannelPolicy,
    onGeometryReady: (reader) => input.getPetManager()?.setDisplayGeometryReader(reader),
    onGeometryChange: (subscribe) => input.getPetManager()?.setDisplayGeometrySubscriber(subscribe),
  });
}
