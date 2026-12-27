import { contextBridge, ipcRenderer } from 'electron';
import type {
  PetChatWindowState,
  AppWindowRole,
  WbfmPetChatWindowBridge,
  WbfmVoiceBridge,
} from '@wbfm/shared/pet';
import { petBridge as pet } from './pet-bridge';
import type { WbfmStageBridge } from '@wbfm/shared/stage';
import type { WbfmUpdaterBridge } from '@wbfm/shared/updater';
import type { WbfmNotifyBridge } from '@wbfm/shared/notify';
import type { WbfmAwarenessBridge } from '@wbfm/shared/awareness';
import type { WbfmObservationBridge } from '@wbfm/shared/observation';
import type { WbfmDialogBridge } from '@wbfm/shared/dialog';
import type {
  WbfmBackgroundBridge,
  WbfmBackgroundFile,
  WbfmBackgroundPickResult,
} from '@wbfm/shared/background';
import type { WbfmSearchBridge } from '@wbfm/shared/search';

// sandbox preload 的运行时限制与宠物通道常量见 ./pet-bridge；
// 这里的类型导入会被编译擦除，不能引入 shared 的运行时代码。
/** v6.4 M1：私聊独立窗四通道（与 packages/shared/src/pet/window/chat-window-ipc.ts 字面一致） */
const PET_CHAT_OPEN_CHANNEL = 'pet-chat:open';
const PET_CHAT_CLOSE_CHANNEL = 'pet-chat:close';
const PET_CHAT_MINIMIZE_CHANNEL = 'pet-chat:minimize';
const PET_CHAT_FOCUS_MAIN_CHANNEL = 'pet-chat:focus-main';
/** v6.5 M2：窗口状态四通道（与 packages/shared/src/pet/window/chat-window-ipc.ts 字面一致） */
const PET_CHAT_GET_STATE_CHANNEL = 'pet-chat:get-state';
const PET_CHAT_SET_PINNED_CHANNEL = 'pet-chat:set-pinned';
const PET_CHAT_SET_MUTED_CHANNEL = 'pet-chat:set-muted';
const PET_CHAT_RESET_POSITION_CHANNEL = 'pet-chat:reset-position';
/** v6.4 M2：语音出口四通道（与 packages/shared/src/pet/window/voice-outlet.ts 字面一致） */
const VOICE_CLAIM_CHANNEL = 'voice:claim';
const VOICE_RELEASE_CHANNEL = 'voice:release';
const VOICE_OWNER_CHANNEL = 'voice:owner';
const VOICE_STATE_CHANNEL = 'voice:state';

/**
 * 最小 preload：
 * - 暴露托管服务的 baseUrl 与一次性 token（生产态注入）
 * - 暴露 updater 桥（ipcRenderer 白名单通道），不开放任何 Node 能力
 *   （sandbox:true 下 require 仅有 electron 的 polyfill）
 */
function readArg(name: string): string {
  const prefix = `--${name}=`;
  const hit = process.argv.find((arg) => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : '';
}

const token = readArg('wbfm-token');
const baseUrl = readArg('wbfm-base-url');

const updater: WbfmUpdaterBridge = {
  getStatus: () => ipcRenderer.invoke('updater:get-status'),
  check: () => ipcRenderer.invoke('updater:check'),
  download: () => ipcRenderer.invoke('updater:download'),
  install: () => ipcRenderer.invoke('updater:install'),
  setChannel: (channel) => ipcRenderer.invoke('updater:set-channel', channel),
  onEvent: (cb) => {
    const handler = (_event: unknown, payload: Parameters<typeof cb>[0]) => cb(payload);
    ipcRenderer.on('updater:event', handler);
    return () => ipcRenderer.removeListener('updater:event', handler);
  },
};

/**
 * 命令面板桥（M5）：主进程 globalShortcut(Ctrl+K) 触发 command-palette:open，
 * 渲染进程通过 onOpen 订阅并打开面板。
 */
const commandPalette = {
  onOpen: (cb: () => void): (() => void) => {
    const handler = () => cb();
    ipcRenderer.on('command-palette:open', handler);
    return () => ipcRenderer.removeListener('command-palette:open', handler);
  },
};

/**
 * 快捷键浮层桥（v1.2 M5）：主进程 globalShortcut(Ctrl+/) 触发 shortcuts:open。
 */
const shortcuts = {
  onOpen: (cb: () => void): (() => void) => {
    const handler = () => cb();
    ipcRenderer.on('shortcuts:open', handler);
    return () => ipcRenderer.removeListener('shortcuts:open', handler);
  },
};

/** 订阅主进程单向广播，返回取消订阅 */
function subscribe(channel: string, cb: (payload: unknown) => void): () => void {
  const handler = (_event: unknown, payload: unknown) => cb(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

/**
 * v6.4 M1 私聊独立窗桥：打开/关闭/最小化/回工作台。
 * 无窗口控制权限以外的能力；promptKey 只预填草稿。
 */
const petChatWindow: WbfmPetChatWindowBridge = {
  open: (promptKey) =>
    ipcRenderer.invoke(PET_CHAT_OPEN_CHANNEL, promptKey) as Promise<boolean>,
  close: () => ipcRenderer.invoke(PET_CHAT_CLOSE_CHANNEL) as Promise<void>,
  minimize: () => ipcRenderer.send(PET_CHAT_MINIMIZE_CHANNEL),
  focusMain: (path?: string) => ipcRenderer.send(PET_CHAT_FOCUS_MAIN_CHANNEL, path),
  getState: () => ipcRenderer.invoke(PET_CHAT_GET_STATE_CHANNEL) as Promise<PetChatWindowState>,
  setPinned: (pinned) =>
    ipcRenderer.invoke(PET_CHAT_SET_PINNED_CHANNEL, { pinned }) as Promise<PetChatWindowState>,
  setMuted: (muted) =>
    ipcRenderer.invoke(PET_CHAT_SET_MUTED_CHANNEL, { muted }) as Promise<PetChatWindowState>,
  resetPosition: () =>
    ipcRenderer.invoke(PET_CHAT_RESET_POSITION_CHANNEL) as Promise<PetChatWindowState>,
};

/**
 * v6.4 M2 语音出口桥：claim/release/getState + owner 订阅。
 * owner 身份由主进程按窗口实例判定，渲染层只消费结果。
 */
const voice: WbfmVoiceBridge = {
  claim: (request) => ipcRenderer.invoke(VOICE_CLAIM_CHANNEL, request),
  release: (request) => ipcRenderer.invoke(VOICE_RELEASE_CHANNEL, request) as Promise<void>,
  getState: () => ipcRenderer.invoke(VOICE_STATE_CHANNEL),
  onOwner: (cb) => subscribe(VOICE_OWNER_CHANNEL, (payload) => cb(payload as Parameters<typeof cb>[0])),
};

/**
 * 舞台桥（v1.9）：主窗 open/isOpen/onOpenChange；舞台窗 close/capture。
 */
const stage: WbfmStageBridge = {
  open: (target?: { runId?: string; meetingId?: string; theater?: boolean }) =>
    ipcRenderer.invoke('stage:open', target) as Promise<boolean>,
  openMeeting: (meetingId: string) =>
    ipcRenderer.invoke('stage:open', { meetingId }) as Promise<boolean>,
  close: () => ipcRenderer.invoke('stage:close'),
  toggleFullscreen: () => ipcRenderer.invoke('stage:toggle-fullscreen') as Promise<boolean>,
  isOpen: () => ipcRenderer.invoke('stage:is-open') as Promise<boolean>,
  capture: () =>
    ipcRenderer.invoke('stage:capture') as Promise<{ saved: boolean; canceled?: boolean }>,
  onOpenChange: (cb) => subscribe('stage:open-changed', (payload) => cb(Boolean(payload))),
};

/**
 * v1.7 系统通知桥：角色化提醒无演出出口时的兜底（白名单单一通道）。
 */
const notify: WbfmNotifyBridge = {
  show: (payload) => ipcRenderer.invoke('notify:show', payload),
};

/**
 * v2.0 M3 系统事件感知桥：默认关闭，渲染端按用户授权 setEnabled；
 * 主进程仅在武装后广播电源/空闲事件，白名单两通道。
 */
const awareness: WbfmAwarenessBridge = {
  setEnabled: (enabled) => ipcRenderer.invoke('awareness:set-enabled', enabled),
  onEvent: (cb) =>
    subscribe('awareness:event', (payload) => cb(payload as Parameters<typeof cb>[0])),
};

/**
 * v7.67 M2 桌面观察运行时桥：默认关闭，渲染端按设置武装；
 * 主进程调度/采集/暂停/清除，状态经 observation:status 单向广播。
 */
const observation: WbfmObservationBridge = {
  configure: (settings) => ipcRenderer.invoke('observation:configure', settings),
  pause: () => ipcRenderer.invoke('observation:pause'),
  resume: () => ipcRenderer.invoke('observation:resume'),
  clear: () => ipcRenderer.invoke('observation:clear'),
  stop: () => ipcRenderer.invoke('observation:stop'),
  observeOnce: (settings) => ipcRenderer.invoke('observation:observe-once', settings),
  getStatus: () => ipcRenderer.invoke('observation:get-status'),
  onStatus: (cb) => subscribe('observation:status', (payload) => cb(payload as Parameters<typeof cb>[0])),
  onScene: (cb) => subscribe('observation:scene', (payload) => cb(payload as Parameters<typeof cb>[0])),
};

/**
 * v2.7 站内深链桥：主进程中继桌宠/通知的站内路径，主窗 App Router 接收后跳转。
 */
const appLinks = {
  onOpen: (cb: (path: string) => void): (() => void) =>
    subscribe('app:deep-link', (payload) => cb(String(payload))),
};

/**
 * v2.11 桌面目录选择桥：外部代理 cwd 选择（单通道，无其他壳能力）。
 */
const dialog: WbfmDialogBridge = {
  pickDirectory: () => ipcRenderer.invoke('dialog:pick-directory') as Promise<string | null>,
};

/**
 * 联网搜索桥：一键用本机 Docker 拉起 SearXNG（不开放任意命令执行）。
 */
const search: WbfmSearchBridge = {
  deploySearxng: (port?: number) => ipcRenderer.invoke('search:deploy-searxng', port),
};

/**
 * v4.4 M2 背景文件桥：选择/列表/删除，仅主窗可用；
 * 真实路径不出主进程，渲染层只拿 id 与元数据。
 */
const background: WbfmBackgroundBridge = {
  pick: () => ipcRenderer.invoke('background:pick') as Promise<WbfmBackgroundPickResult>,
  list: () => ipcRenderer.invoke('background:list') as Promise<WbfmBackgroundFile[]>,
  remove: (id) => ipcRenderer.invoke('background:remove', id) as Promise<boolean>,
};

const appWindow = {
  getRole: () => ipcRenderer.invoke('app:get-window-role') as Promise<AppWindowRole>, getRoleSync: () => ipcRenderer.sendSync('app:get-window-role-sync') as AppWindowRole,
  /** 主窗自绘标题条：按主题更新 Windows Controls Overlay 配色与原生主题 */
  setTitleBarOverlay: (options: { color: string; symbolColor: string; height?: number }) =>
    ipcRenderer.send('app:set-titlebar-overlay', options),
  setNativeTheme: (mode: 'light' | 'dark' | 'system') =>
    ipcRenderer.send('app:set-native-theme', mode),
};

contextBridge.exposeInMainWorld('wbfm', {
  token,
  baseUrl,
  isManaged: Boolean(token),
  appWindow,
  updater,
  commandPalette,
  shortcuts,
  pet,
  petChatWindow,
  voice,
  stage,
  notify,
  awareness,
  observation,
  appLinks,
  dialog,
  background,
  search,
});
