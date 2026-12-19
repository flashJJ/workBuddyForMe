import { describe, expect, it } from 'vitest';
import {
  deriveServerDesktopTargetId,
  isServerDerivedDesktopTarget,
  isServerDerivedDesktopTicket,
} from '../desktop-derived-target';

describe('v7.10 Task 4/7：服务端派生目标（app_launch/browser_open）', () => {
  it('仅按服务端规范化参数派生目标并严格匹配 generation 0', () => {
    expect(deriveServerDesktopTargetId('app_launch', { target: 'notepad.exe', args: [] }))
      .toBe('app:notepad.exe');
    expect(deriveServerDesktopTargetId('browser_open', {
      url: 'http://127.0.0.1:1/p', runId: 'r1', allowDomains: [], denyDomains: [],
    })).toBe('browser:http://127.0.0.1:1/p');
    expect(deriveServerDesktopTargetId('mouse_click', { x: 1, y: 2 })).toBeNull();
    expect(deriveServerDesktopTargetId('app_launch', { target: '' })).toBeNull();
    expect(deriveServerDesktopTargetId('browser_open', {})).toBeNull();

    expect(isServerDerivedDesktopTarget({
      toolName: 'app_launch', targetId: 'app:notepad.exe', observationGeneration: 0,
      normalizedArgs: { target: 'notepad.exe', args: [] },
    })).toBe(true);
    expect(isServerDerivedDesktopTarget({
      toolName: 'app_launch', targetId: 'app:calc.exe', observationGeneration: 0,
      normalizedArgs: { target: 'notepad.exe', args: [] },
    })).toBe(false);
    expect(isServerDerivedDesktopTarget({
      toolName: 'app_launch', targetId: 'app:notepad.exe', observationGeneration: 1,
      normalizedArgs: { target: 'notepad.exe', args: [] },
    })).toBe(false);
    expect(isServerDerivedDesktopTarget({
      toolName: 'browser_open', targetId: 'browser:http://127.0.0.1:1/p', observationGeneration: 0,
      normalizedArgs: { url: 'http://127.0.0.1:1/p', runId: 'r1' },
    })).toBe(true);
    expect(isServerDerivedDesktopTarget({
      toolName: 'browser_open', targetId: 'browser:http://127.0.0.1:1/p', observationGeneration: 0,
      normalizedArgs: { url: 'http://127.0.0.1:1/other', runId: 'r1' },
    })).toBe(false);
    for (const toolName of ['mouse_click', 'browser_click', 'browser_close', 'window_focus', 'keyboard_type']) {
      expect(isServerDerivedDesktopTarget({
        toolName, targetId: `${toolName}:desktop`, observationGeneration: 0, normalizedArgs: {},
      })).toBe(false);
    }
  });

  it('redeem 复核：派生目标仅接受固定路由/形状/代际 0；其他 route 与代际拒绝', () => {
    expect(isServerDerivedDesktopTicket({
      route: '/app/launch', targetId: 'app:notepad.exe', observationGeneration: 0,
    })).toBe(true);
    expect(isServerDerivedDesktopTicket({
      route: '/browser/open', targetId: 'browser:http://127.0.0.1:1/p', observationGeneration: 0,
    })).toBe(true);
    expect(isServerDerivedDesktopTicket({
      route: '/app/launch', targetId: 'app:', observationGeneration: 0,
    })).toBe(false);
    expect(isServerDerivedDesktopTicket({
      route: '/app/launch', targetId: 'browser:http://127.0.0.1:1/p', observationGeneration: 0,
    })).toBe(false);
    expect(isServerDerivedDesktopTicket({
      route: '/app/launch', targetId: 'app:notepad.exe', observationGeneration: 1,
    })).toBe(false);
    expect(isServerDerivedDesktopTicket({
      route: '/input/mouse-click', targetId: 'app:notepad.exe', observationGeneration: 0,
    })).toBe(false);
    expect(isServerDerivedDesktopTicket({
      route: '/browser/close', targetId: 'browser:session', observationGeneration: 0,
    })).toBe(false);
  });
});
