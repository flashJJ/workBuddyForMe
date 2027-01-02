// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearRecentCommands,
  readPinnedCommands,
  readRecentCommands,
  recordRecentCommand,
  togglePinnedCommand,
} from './recent-commands';

describe('命令面板最近使用（v4.17）', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('最近执行的命令置顶且去重', () => {
    recordRecentCommand('nav:chat');
    recordRecentCommand('nav:settings');
    recordRecentCommand('nav:chat');
    expect(readRecentCommands()).toEqual(['nav:chat', 'nav:settings']);
  });

  it('最多保留 5 条', () => {
    for (const id of ['a', 'b', 'c', 'd', 'e', 'f']) recordRecentCommand(id);
    expect(readRecentCommands()).toEqual(['f', 'e', 'd', 'c', 'b']);
  });

  it('本地存储损坏时降级为空列表', () => {
    window.localStorage.setItem('wbfm.commandPalette.recent', '{oops');
    expect(readRecentCommands()).toEqual([]);
  });

  it('固定/取消固定：保留固定顺序，最多 8 个，超限不写入', () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
    for (const [index, id] of ids.entries()) {
      expect(togglePinnedCommand(id)).toEqual({
        ok: true,
        pinned: true,
        pinnedIds: ids.slice(0, index + 1),
      });
    }
    expect(readPinnedCommands()).toEqual(ids);
    expect(togglePinnedCommand('i')).toEqual({ ok: false, pinned: false, pinnedIds: ids });
    expect(readPinnedCommands()).toEqual(ids);

    expect(togglePinnedCommand('b')).toEqual({
      ok: true,
      pinned: false,
      pinnedIds: ['a', 'c', 'd', 'e', 'f', 'g', 'h'],
    });
    expect(togglePinnedCommand('i')).toEqual({
      ok: true,
      pinned: true,
      pinnedIds: ['a', 'c', 'd', 'e', 'f', 'g', 'h', 'i'],
    });
  });

  it('清空最近使用不影响已固定；固定时传入有效命令集可清理陈旧 ID 并释放名额', () => {
    recordRecentCommand('nav:chat');
    recordRecentCommand('nav:settings');
    togglePinnedCommand('nav:chat');
    clearRecentCommands();
    expect(readRecentCommands()).toEqual([]);
    expect(window.localStorage.getItem('wbfm.commandPalette.recent')).toBeNull();
    expect(readPinnedCommands()).toEqual(['nav:chat']);

    window.localStorage.setItem(
      'wbfm.commandPalette.pinned',
      JSON.stringify(['stale', 'nav:chat']),
    );
    expect(togglePinnedCommand('nav:tasks', ['nav:chat', 'nav:tasks'])).toEqual({
      ok: true,
      pinned: true,
      pinnedIds: ['nav:chat', 'nav:tasks'],
    });
    expect(readPinnedCommands()).toEqual(['nav:chat', 'nav:tasks']);
  });
});
