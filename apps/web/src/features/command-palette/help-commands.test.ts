// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CommandContext } from '@wbfm/shared/command';
import type { MessageKey } from '@wbfm/shared/i18n';
import { GLOBAL_SEARCH_EVENT } from '@/features/global-search';
import { SHORTCUTS_OPEN_EVENT } from '@/features/shortcuts';
import { createHelpCommands } from './help-commands';

const ctx = (): CommandContext => ({
  navigate: vi.fn(),
  close: vi.fn(),
  conversationId: null,
});

describe('命令面板「快捷键与用法」组（v4.18 / UX-06 直达改键）', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('查看快捷键派发普通打开事件；自定义快捷键派发 edit:true（命令面板入口直达改键）', () => {
    const events: Array<{ type: string; edit?: boolean }> = [];
    const onShortcuts = (event: Event) => {
      const detail = (event as CustomEvent<{ edit?: boolean } | undefined>).detail;
      events.push({ type: event.type, edit: detail?.edit });
    };
    const onSearch = (event: Event) => events.push({ type: event.type });
    window.addEventListener(SHORTCUTS_OPEN_EVENT, onShortcuts);
    window.addEventListener(GLOBAL_SEARCH_EVENT, onSearch);

    const commands = createHelpCommands({
      t: (key: MessageKey) => String(key),
      navigate: vi.fn(),
      openSettings: vi.fn(),
      notify: vi.fn(),
    });
    const show = commands.find((cmd) => cmd.id === 'help:shortcuts');
    const customize = commands.find((cmd) => cmd.id === 'help:shortcuts-customize');
    const search = commands.find((cmd) => cmd.id === 'help:search');
    expect(show).toBeDefined();
    expect(customize).toBeDefined();
    expect(search).toBeDefined();
    expect(customize?.label).toBe('commandPalette.commands.shortcutsCustomize.label');

    show?.action(ctx());
    customize?.action(ctx());
    search?.action(ctx());

    expect(events).toEqual([
      { type: SHORTCUTS_OPEN_EVENT, edit: false },
      { type: SHORTCUTS_OPEN_EVENT, edit: true },
      { type: GLOBAL_SEARCH_EVENT },
    ]);
    window.removeEventListener(SHORTCUTS_OPEN_EVENT, onShortcuts);
    window.removeEventListener(GLOBAL_SEARCH_EVENT, onSearch);
  });
});
