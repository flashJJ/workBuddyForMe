import { app, type BrowserWindow } from 'electron';
import { startComputerControl, type ComputerControl } from '../control-bootstrap';
import type { PetManager } from '../../pet/pet-manager';

/** 应用 composition root：computer control 与 pet 共用只读 display registry。 */
export async function startAppComputerControl(input: {
  isPackaged: boolean;
  getMainWindow: () => BrowserWindow | null;
  getPetManager: () => PetManager | null;
}): Promise<ComputerControl> {
  return startComputerControl({
    userDataDir: app.getPath('userData'),
    isPackaged: input.isPackaged,
    getMainWindow: input.getMainWindow,
    getPetManager: input.getPetManager,
    onGeometryReady: (reader) => input.getPetManager()?.setDisplayGeometryReader(reader),
    onGeometryChange: (subscribe) => input.getPetManager()?.setDisplayGeometrySubscriber(subscribe),
  });
}
