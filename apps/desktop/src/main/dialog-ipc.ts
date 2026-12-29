import { dialog } from 'electron';

/**
 * v2.11 桌面目录选择 IPC（外部代理工作目录）：
 * - 单通道 `dialog:pick-directory`；取消返回 null；
 * - picker 可注入（测试不弹真实系统对话框）；
 * - v7.70：仅主窗 sender 可调用（非白名单返回 null 且不弹系统对话框）。
 */
export interface DialogIpcEventLike {
  sender: unknown;
}

interface DialogIpcMainLike {
  handle(channel: string, listener: (event: DialogIpcEventLike) => unknown): void;
}

type DirectoryPicker = () => Promise<string | null>;

const defaultPicker: DirectoryPicker = async () => {
  const result = await dialog.showOpenDialog({ properties: ['openDirectory'] });
  if (result.canceled || result.filePaths.length === 0) return null;
  return result.filePaths[0] ?? null;
};

export interface RegisterDialogIpcDeps {
  /** 发送方是否为主窗 webContents */
  fromMain: (sender: unknown) => boolean;
  picker?: DirectoryPicker;
}

export function registerDialogIpc(
  ipc: DialogIpcMainLike,
  deps: RegisterDialogIpcDeps,
): void {
  const picker = deps.picker ?? defaultPicker;
  ipc.handle('dialog:pick-directory', (event) =>
    (deps.fromMain(event.sender) ? picker() : Promise.resolve(null)));
}
