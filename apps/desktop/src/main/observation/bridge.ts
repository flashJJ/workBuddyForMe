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

export interface ObservationIpcEventLike {
  sender: unknown;
}

export interface ObservationIpcMainLike {
  handle(
    channel: string,
    listener: (event: ObservationIpcEventLike, ...args: unknown[]) => unknown,
  ): void;
  removeHandler(channel: string): void;
}

export interface RegisterObservationIpcDeps {
  ipc: ObservationIpcMainLike;
  runtime: ObservationRuntime;
  /** v7.70：仅主窗/桌宠窗/私聊窗可调用观察 IPC（未授权 sender 不得改状态或触发单次观察） */
  isAllowedSender: (sender: unknown) => boolean;
}

/** 注册观察 IPC；返回注销函数（移除全部 handler）。载荷非法时归一为关闭/默认，不抛错。 */
export function registerObservationIpc(deps: RegisterObservationIpcDeps): () => void {
  const { ipc, runtime, isAllowedSender } = deps;
  const allowed = (event: ObservationIpcEventLike): boolean => isAllowedSender(event?.sender);
  ipc.handle(OBSERVATION_IPC_CHANNELS.configure, (event, raw) =>
    allowed(event)
      ? runtime.configure(normalizeObservationSettings(raw))
      : runtime.getStatus());
  ipc.handle(OBSERVATION_IPC_CHANNELS.pause, (event) =>
    allowed(event) ? runtime.pause() : runtime.getStatus());
  ipc.handle(OBSERVATION_IPC_CHANNELS.resume, (event) =>
    allowed(event) ? runtime.resume() : runtime.getStatus());
  ipc.handle(OBSERVATION_IPC_CHANNELS.clear, (event) =>
    allowed(event) ? runtime.clear() : runtime.getStatus());
  ipc.handle(OBSERVATION_IPC_CHANNELS.stop, (event) =>
    allowed(event) ? runtime.stopObserving() : runtime.getStatus());
  ipc.handle(OBSERVATION_IPC_CHANNELS.observeOnce, (event, raw) =>
    allowed(event)
      ? runtime.runOnce(raw === undefined ? undefined : normalizeObservationSettings(raw))
      : null);
  ipc.handle(OBSERVATION_IPC_CHANNELS.getStatus, (event) =>
    allowed(event) ? runtime.getStatus() : null);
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
