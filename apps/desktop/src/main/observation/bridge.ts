/** v7.67 M2：观察运行时 IPC 桥（与 awareness:set-enabled 同模式；白名单通道注册与注销）。 */
import type { ObservationDesktopStatus } from '@wbfm/shared/observation';
import type { ObservationRuntime } from './runtime';
import { normalizeObservationSettings } from './settings';

export const OBSERVATION_IPC_CHANNELS = {
  configure: 'observation:configure',
  pause: 'observation:pause',
  resume: 'observation:resume',
  clear: 'observation:clear',
  stop: 'observation:stop',
  observeOnce: 'observation:observe-once',
  getStatus: 'observation:get-status',
  statusEvent: 'observation:status',
  sceneEvent: 'observation:scene',
} as const;

export interface ObservationIpcMainLike {
  handle(channel: string, listener: (event: unknown, ...args: unknown[]) => unknown): void;
  removeHandler(channel: string): void;
}

export interface RegisterObservationIpcDeps {
  ipc: ObservationIpcMainLike;
  runtime: ObservationRuntime;
}

/** 注册观察 IPC；返回注销函数（移除全部 handler）。载荷非法时归一为关闭/默认，不抛错。 */
export function registerObservationIpc(deps: RegisterObservationIpcDeps): () => void {
  const { ipc, runtime } = deps;
  ipc.handle(OBSERVATION_IPC_CHANNELS.configure, (_event, raw) =>
    runtime.configure(normalizeObservationSettings(raw)));
  ipc.handle(OBSERVATION_IPC_CHANNELS.pause, () => runtime.pause());
  ipc.handle(OBSERVATION_IPC_CHANNELS.resume, () => runtime.resume());
  ipc.handle(OBSERVATION_IPC_CHANNELS.clear, () => runtime.clear());
  ipc.handle(OBSERVATION_IPC_CHANNELS.stop, () => runtime.stopObserving());
  ipc.handle(OBSERVATION_IPC_CHANNELS.observeOnce, (_event, raw) =>
    runtime.runOnce(raw === undefined ? undefined : normalizeObservationSettings(raw)));
  ipc.handle(OBSERVATION_IPC_CHANNELS.getStatus, () => runtime.getStatus());
  return () => {
    ipc.removeHandler(OBSERVATION_IPC_CHANNELS.configure);
    ipc.removeHandler(OBSERVATION_IPC_CHANNELS.pause);
    ipc.removeHandler(OBSERVATION_IPC_CHANNELS.resume);
    ipc.removeHandler(OBSERVATION_IPC_CHANNELS.clear);
    ipc.removeHandler(OBSERVATION_IPC_CHANNELS.stop);
    ipc.removeHandler(OBSERVATION_IPC_CHANNELS.observeOnce);
    ipc.removeHandler(OBSERVATION_IPC_CHANNELS.getStatus);
  };
}

export type { ObservationDesktopStatus };
