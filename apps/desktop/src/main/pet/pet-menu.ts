/**
 * 桌宠右键菜单（v1.1 M2 从 pet-manager 抽出，模板零改动）。
 *
 * 两条触发路径（在 manager 侧接线）：
 *  - 头部 no-drag 区：渲染层 onContextMenu → pet:show-menu IPC；
 *  - 身体 drag 区（非客户区，DOM 事件被吞）：Electron 'system-context-menu'
 *    事件 preventDefault 后走本菜单。
 *
 * 必须显式指定所属窗口 popup：桌宠经 showInactive 弹出、通常不是活动窗口，
 * popup({}) 无主窗口时菜单可能不显示或立即消失。
 */
import { Menu, type BrowserWindow } from 'electron';
import type { PetChatPromptKey, PetCompanionSettings, PetQuickAction } from '@wbfm/shared/pet';

/**
 * 右键菜单勾选态缓存：只接受完整的布尔字段，非法上报直接忽略。
 * 主进程不持久化伴身设置，真实值以渲染层语音设置为准。
 */
export class PetCompanionSettingsStore {
  private value: PetCompanionSettings = { muted: false, proactive: false };

  get(): PetCompanionSettings {
    return this.value;
  }

  update(raw: unknown): void {
    if (!raw || typeof raw !== 'object') return;
    const next = raw as Partial<PetCompanionSettings>;
    if (typeof next.muted !== 'boolean' || typeof next.proactive !== 'boolean') return;
    this.value = { muted: next.muted, proactive: next.proactive };
  }
}

/** 菜单动作集（manager 组装并注入持久化/关窗副作用） */
export interface PetContextMenuActions {
  isClickThrough: boolean;
  /** 静音 / 主动说话勾选态（渲染层上报的最近状态） */
  companion: PetCompanionSettings;
  /** 唤回主窗；path 为站内深链（如 /settings#panel-...） */
  focusMain(path?: string): void;
  toggleClickThrough(): void;
  /** v5.6：陪伴信号会话级暂停（不改变用户设置） */
  presencePaused: boolean;
  togglePresencePause(): void;
  /** v3.0 M1：静音 / 主动说话 / 干饭 / 炸毛（由渲染层执行并回报台词） */
  quickAction(action: PetQuickAction): void;
  /** v4.15：唤回主窗到对话页并下发语义键（主窗只预填草稿，不自动发送） */
  requestChat(key: PetChatPromptKey): void;
  hide(): void;
}

/** 仅用于 popup({ window })；真实场景传 Electron BrowserWindow（测试传假窗） */
type PetMenuWindow = unknown;

/** 测试可注入菜单弹出（默认 Electron Menu） */
export type ShowPetContextMenu = (
  win: PetMenuWindow,
  actions: PetContextMenuActions,
) => void;

/** 默认 Electron 菜单：回主窗 / 穿透 / 互动与不打扰 / 隐藏 */
export const showDefaultPetContextMenu: ShowPetContextMenu = (win, actions) => {
  const menu = Menu.buildFromTemplate([
    { label: '回到主窗口', click: () => actions.focusMain() },
    {
      label: '聊两句',
      submenu: [
        { label: '问候一下', click: () => actions.requestChat('greet') },
        { label: '求安慰', click: () => actions.requestChat('comfort') },
        { label: '陪我玩', click: () => actions.requestChat('play') },
      ],
    },
    // v7.67 M3：只读单次观察（授权/采集/分析/气泡由观察运行时与 core 处理，不自动操作）
    { label: '看看我屏幕', click: () => actions.quickAction('observe-screen') },
    {
      label: '设置：AI 日常剧情',
      click: () => actions.focusMain('/settings#panel-script-schedule'),
    },
    {
      label: '鼠标穿透（点击落到下层）',
      type: 'checkbox',
      checked: actions.isClickThrough,
      click: () => actions.toggleClickThrough(),
    },
    {
      label: '暂停陪伴信号（传感器）',
      type: 'checkbox',
      checked: actions.presencePaused,
      click: () => actions.togglePresencePause(),
    },
    { type: 'separator' },
    { label: '喂一口（干饭）', click: () => actions.quickAction('play-eat-rice') },
    { label: '叫它胖（炸毛）', click: () => actions.quickAction('play-called-fat') },
    { label: '现编一段（AI 剧情）', click: () => actions.quickAction('generate-script') },
    { type: 'separator' },
    {
      label: '静音（不播放语音）',
      type: 'checkbox',
      checked: actions.companion.muted,
      click: () => actions.quickAction('toggle-mute'),
    },
    {
      label: '主动说话',
      type: 'checkbox',
      checked: actions.companion.proactive,
      click: () => actions.quickAction('toggle-proactive'),
    },
    { type: 'separator' },
    { label: '隐藏桌宠', click: () => actions.hide() },
  ]);
  menu.popup({ window: win as unknown as BrowserWindow });
};
