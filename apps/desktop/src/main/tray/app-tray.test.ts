import { describe, expect, it, vi } from 'vitest';
import type { MenuItemConstructorOptions } from 'electron';

vi.mock('electron', () => ({
  app: { isPackaged: false },
  BrowserWindow: vi.fn(),
  shell: { openExternal: vi.fn() },
  Menu: { buildFromTemplate: vi.fn() },
  Tray: vi.fn(),
}));

import { AppTray, buildTrayMenuTemplate, type TrayActions } from './app-tray';

function createActions(): TrayActions {
  return {
    showMain: vi.fn(),
    hideMain: vi.fn(),
    togglePet: vi.fn(),
    openStage: vi.fn(),
    quit: vi.fn(),
  };
}

function find(items: MenuItemConstructorOptions[], label: string): MenuItemConstructorOptions {
  const item = items.find((entry) => entry.label === label);
  if (!item) throw new Error(`菜单项缺失：${label}`);
  return item;
}

function click(item: MenuItemConstructorOptions): void {
  (item.click as (() => void) | undefined)?.();
}

describe('桌面常驻托盘菜单', () => {
  it('主窗可见时「显示」禁用、「隐藏」可点', () => {
    const actions = createActions();
    const items = buildTrayMenuTemplate(
      { mainVisible: true, petOpen: false, hasStage: false },
      actions,
    );
    expect(find(items, '显示主窗口').enabled).toBe(false);
    const hide = find(items, '隐藏主窗口');
    expect(hide.enabled).toBe(true);
    click(hide);
    expect(actions.hideMain).toHaveBeenCalledTimes(1);
  });

  it('主窗隐藏时「显示」可点，点击唤回主窗', () => {
    const actions = createActions();
    const items = buildTrayMenuTemplate(
      { mainVisible: false, petOpen: true, hasStage: false },
      actions,
    );
    const show = find(items, '显示主窗口');
    expect(show.enabled).toBe(true);
    click(show);
    expect(actions.showMain).toHaveBeenCalledTimes(1);
  });

  it('桌宠开关是勾选项，点击切换', () => {
    const actions = createActions();
    const items = buildTrayMenuTemplate(
      { mainVisible: true, petOpen: true, hasStage: false },
      actions,
    );
    const pet = find(items, '桌宠');
    expect(pet.type).toBe('checkbox');
    expect(pet.checked).toBe(true);
    click(pet);
    expect(actions.togglePet).toHaveBeenCalledTimes(1);
  });

  it('陪伴信号开启时出现暂停项，勾选态与点击同步；关闭时不出现', () => {
    const actions = { ...createActions(), togglePresencePause: vi.fn() };
    const items = buildTrayMenuTemplate(
      {
        mainVisible: true,
        petOpen: true,
        hasStage: false,
        presenceAvailable: true,
        presencePaused: true,
      },
      actions,
    );
    const pause = find(items, '暂停陪伴信号');
    expect(pause.type).toBe('checkbox');
    expect(pause.checked).toBe(true);
    click(pause);
    expect(actions.togglePresencePause).toHaveBeenCalledTimes(1);

    const without = buildTrayMenuTemplate(
      { mainVisible: true, petOpen: true, hasStage: false, presenceAvailable: false },
      actions,
    );
    expect(without.some((item) => item.label === '暂停陪伴信号')).toBe(false);
  });

  it('漫游开启时出现暂停漫步/回到原位项；关闭时不出现', () => {
    const actions = {
      ...createActions(),
      toggleRoamingPause: vi.fn(),
      returnRoamHome: vi.fn(),
    };
    const items = buildTrayMenuTemplate(
      {
        mainVisible: true,
        petOpen: true,
        hasStage: false,
        roamingAvailable: true,
        roamingPaused: false,
        roamingCanReturn: true,
      },
      actions,
    );
    const pause = find(items, '暂停漫步');
    expect(pause.type).toBe('checkbox');
    expect(pause.checked).toBe(false);
    click(pause);
    expect(actions.toggleRoamingPause).toHaveBeenCalledTimes(1);

    const home = find(items, '回到原位');
    expect(home.enabled).toBe(true);
    click(home);
    expect(actions.returnRoamHome).toHaveBeenCalledTimes(1);

    const notReturnable = buildTrayMenuTemplate(
      {
        mainVisible: true,
        petOpen: true,
        hasStage: false,
        roamingAvailable: true,
        roamingPaused: true,
        roamingCanReturn: false,
      },
      actions,
    );
    expect(find(notReturnable, '暂停漫步').checked).toBe(true);
    expect(find(notReturnable, '回到原位').enabled).toBe(false);

    const without = buildTrayMenuTemplate(
      { mainVisible: true, petOpen: true, hasStage: false, roamingAvailable: false },
      actions,
    );
    expect(without.some((item) => item.label === '暂停漫步' || item.label === '回到原位')).toBe(false);
  });

  it('舞台入口按可用性出现，子菜单区分自由舞台与小剧场', () => {
    const actions = createActions();
    const withoutStage = buildTrayMenuTemplate(
      { mainVisible: true, petOpen: false, hasStage: false },
      actions,
    );
    expect(withoutStage.some((item) => item.label === '全屏舞台')).toBe(false);

    const withStage = buildTrayMenuTemplate(
      { mainVisible: true, petOpen: false, hasStage: true },
      actions,
    );
    const stage = find(withStage, '全屏舞台');
    const submenu = stage.submenu as MenuItemConstructorOptions[];
    expect(submenu.map((item) => item.label)).toEqual(['自由舞台', '小剧场']);

    click(submenu[0]!);
    expect(actions.openStage).toHaveBeenLastCalledWith({ free: true });
    click(submenu[1]!);
    expect(actions.openStage).toHaveBeenLastCalledWith({ theater: true });
    expect(actions.openStage).toHaveBeenCalledTimes(2);
  });

  it('「彻底退出」始终是最后一项且触发退出', () => {
    const actions = createActions();
    const items = buildTrayMenuTemplate(
      { mainVisible: true, petOpen: true, hasStage: true },
      actions,
    );
    const quit = items.at(-1);
    expect(quit?.label).toBe('彻底退出 WorkBuddyForMe');
    if (quit) click(quit);
    expect(actions.quit).toHaveBeenCalledTimes(1);
  });

  it('托盘创建失败时降级返回 false，不拖垮应用启动', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const tray = new AppTray({
      getMainWindow: () => null,
      isPetOpen: () => false,
      openPet: vi.fn(),
      closePet: vi.fn(),
      quit: vi.fn(),
      createTray: () => {
        throw new Error('no desktop session');
      },
    });
    expect(tray.start()).toBe(false);
    warn.mockRestore();
  });
});
