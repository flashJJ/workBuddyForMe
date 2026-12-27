import type { AppWindowRole, WbfmPetBridge, WbfmPetChatWindowBridge, WbfmVoiceBridge } from '@wbfm/shared/pet';
import type { WbfmStageBridge } from '@wbfm/shared/stage';
import type { WbfmUpdaterBridge } from '@wbfm/shared/updater';
import type { WbfmNotifyBridge } from '@wbfm/shared/notify';
import type { WbfmAwarenessBridge } from '@wbfm/shared/awareness';
import type { WbfmObservationBridge } from '@wbfm/shared/observation';
import type { WbfmDialogBridge } from '@wbfm/shared/dialog';
import type { WbfmBackgroundBridge } from '@wbfm/shared/background';
import type { WbfmSearchBridge } from '@wbfm/shared/search';

/**
 * Electron preload 通过 contextBridge 注入的桥（window.wbfm）。
 * 纯浏览器/SSR 环境为 undefined，使用方须可选访问。
 */
declare global {
  interface Window {
    wbfm?: {
      /** 托管服务 bearer token（仅生产态注入） */
      token?: string;
      /** 托管服务 base URL */
      baseUrl?: string;
      /** 是否处于 Electron 托管模式 */
      isManaged?: boolean;
      /** 只读窗口身份；由主进程按 webContents 判定，供验收脚本选窗 */
      appWindow?: { getRole: () => Promise<AppWindowRole>; getRoleSync?: () => AppWindowRole };
      /** 自动更新桥（preload 注册后可用） */
      updater?: WbfmUpdaterBridge;
      /** 命令面板桥：主进程 Ctrl+K 全局快捷键触发 open 事件 */
      commandPalette?: { onOpen: (cb: () => void) => () => void };
      /** 快捷键浮层桥：主进程 Ctrl+/ 全局快捷键触发 open 事件（M5） */
      shortcuts?: { onOpen: (cb: () => void) => () => void };
      /** 桌宠桥（M4 伴身；仅桌面端 preload 存在，纯浏览器访问为 undefined） */
      pet?: WbfmPetBridge;
      /** v6.4 M1：私聊独立窗桥（打开/关闭/最小化/回工作台；仅桌面端） */
      petChatWindow?: WbfmPetChatWindowBridge;
      /** v6.4：语音出口仲裁桥（实现见 v6.4 M2；仅桌面端存在） */
      voice?: WbfmVoiceBridge;
      /** v1.9 舞台窗桥（全屏舞台/截图/互斥） */
      stage?: WbfmStageBridge;
      /** v1.7 系统通知桥（提醒兜底；仅桌面端 preload 存在） */
      notify?: WbfmNotifyBridge;
      /** v2.0 M3 系统事件感知桥（解锁/锁屏/空闲；默认未武装，仅桌面端存在） */
      awareness?: WbfmAwarenessBridge;
      /** v7.67 M2 桌面观察运行时桥（默认关闭，渲染端按设置武装；仅桌面端存在） */
      observation?: WbfmObservationBridge;
      /** v2.7 站内深链桥（桌宠/通知 → 主窗 App Router） */
      appLinks?: { onOpen: (cb: (path: string) => void) => () => void };
      /** v2.11 桌面目录选择桥（外部代理 cwd） */
      dialog?: WbfmDialogBridge;
      /** v4.4 M2 背景图片/视频桥（选择/列表/删除；仅桌面端） */
      background?: WbfmBackgroundBridge;
      /** 联网搜索桥：一键部署本机 SearXNG（仅桌面端存在） */
      search?: WbfmSearchBridge;
    };
  }
}

export {};
