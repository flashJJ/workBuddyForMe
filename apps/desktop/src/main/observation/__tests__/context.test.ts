import { describe, expect, it } from 'vitest';
import {
  buildObservationContext,
  createObservationPowerTracker,
  foregroundAppLabel,
  isRectCovering,
  isSensitiveProcess,
  normalizeProcessName,
  selectDisplayForForeground,
} from '../context';

function fakeMonitor() {
  const listeners = new Map<string, () => void>();
  return {
    on: (channel: string, listener: () => void) => void listeners.set(channel, listener),
    off: (channel: string) => void listeners.delete(channel),
    getSystemIdleTime: () => 0,
    emit: (channel: string) => listeners.get(channel)?.(),
    listeners,
  };
}

const workArea = { x: 0, y: 0, width: 1920, height: 1040 };
const probe = (processName: string, rect = { x: 0, y: 0, width: 1200, height: 800 }) => ({
  processName,
  rect,
  workAreaPhysical: workArea,
});

describe('observation/context（v7.67 M2）', () => {
  it('电源监听仅在 attach 期间挂载；锁屏/休眠事件映射并在 detach 复位', () => {
    const monitor = fakeMonitor();
    const tracker = createObservationPowerTracker(monitor);
    expect(monitor.listeners.size).toBe(0);
    tracker.attach();
    tracker.attach();
    expect(monitor.listeners.size).toBe(4);
    monitor.emit('lock-screen');
    expect(tracker.state()).toEqual({ locked: true, sleeping: false });
    monitor.emit('unlock-screen');
    monitor.emit('suspend');
    expect(tracker.state()).toEqual({ locked: false, sleeping: true });
    monitor.emit('resume');
    expect(tracker.state()).toEqual({ locked: false, sleeping: false });
    monitor.emit('lock-screen');
    tracker.detach();
    expect(monitor.listeners.size).toBe(0);
    expect(tracker.state()).toEqual({ locked: false, sleeping: false });
  });

  it('进程名归一化与敏感应用黑名单（仅内存比较，不含标题）', () => {
    expect(normalizeProcessName('C:\\Program Files\\KeePassXC.exe')).toBe('keepassxc');
    expect(normalizeProcessName('  Code.EXE ')).toBe('code');
    expect(isSensitiveProcess('KeePassXC.exe')).toBe(true);
    expect(isSensitiveProcess('CredentialUIBroker.exe')).toBe(true);
    expect(isSensitiveProcess('1Password.exe')).toBe(true);
    expect(isSensitiveProcess('Code.exe')).toBe(false);
    expect(isSensitiveProcess('custom-vault.exe', ['custom-vault'])).toBe(true);
    expect(foregroundAppLabel(probe('Code.exe'))).toBe('code');
    expect(foregroundAppLabel(null)).toBeUndefined();
  });

  it('前台矩形覆盖工作区判定（容差 2px，小于工作区不算）', () => {
    expect(isRectCovering({ x: -1, y: 0, width: 1922, height: 1040 }, workArea)).toBe(true);
    expect(isRectCovering({ x: 0, y: 0, width: 1920, height: 1039 }, workArea, 1)).toBe(true);
    expect(isRectCovering({ x: 0, y: 0, width: 1920, height: 1037 }, workArea, 1)).toBe(false);
    expect(isRectCovering({ x: 0, y: 0, width: 0, height: 0 }, workArea)).toBe(false);
  });

  it('多显示器按前台窗口中心选择显示器边界，鼠标在另一屏也能判定全屏', () => {
    const left = {
      displayId: 'left',
      boundsPhysical: { x: 0, y: 0, width: 1920, height: 1080 },
      workAreaPhysical: { x: 0, y: 0, width: 1920, height: 1040 },
    };
    const right = {
      displayId: 'right',
      boundsPhysical: { x: 1920, y: 0, width: 2560, height: 1440 },
      workAreaPhysical: { x: 1920, y: 0, width: 2560, height: 1400 },
    };
    const fullscreenOnRight = { x: 1920, y: 0, width: 2560, height: 1440 };
    expect(selectDisplayForForeground([left, right], fullscreenOnRight, left)).toBe(right);
    expect(selectDisplayForForeground([left, right], fullscreenOnRight, null)).toBe(right);
    expect(selectDisplayForForeground([left, right], { x: 100, y: 100, width: 400, height: 300 }, right)).toBe(left);
    expect(selectDisplayForForeground([], fullscreenOnRight, left)).toBe(left);
    const selected = selectDisplayForForeground([left, right], fullscreenOnRight, left)!;
    expect(selected.workAreaPhysical).toEqual(right.workAreaPhysical);
    const context = buildObservationContext({
      power: { locked: false, sleeping: false }, privacy: false, userPaused: false,
      foreground: {
        processName: 'game.exe', rect: fullscreenOnRight,
        workAreaPhysical: selected.workAreaPhysical, boundsPhysical: selected.boundsPhysical,
      },
    });
    expect(context.fullscreenKnown).toBe(true);
    expect(context.context.fullscreen).toBe(true);
  });

  it('构建上下文：探针缺失时 fullscreen 未知；会议/低电量不伪造；隐私/暂停/敏感应用如实置位', () => {
    const base = { power: { locked: false, sleeping: false }, privacy: false, userPaused: false };
    const unknown = buildObservationContext({ ...base, foreground: null });
    expect(unknown.fullscreenKnown).toBe(false);
    expect(unknown.context).toEqual({});
    expect('meeting' in unknown.context).toBe(false);
    expect('lowBattery' in unknown.context).toBe(false);

    const fullscreen = buildObservationContext({
      ...base,
      foreground: probe('Code.exe', { x: 0, y: 0, width: 1920, height: 1040 }),
    });
    expect(fullscreen.fullscreenKnown).toBe(true);
    expect(fullscreen.context.fullscreen).toBe(true);

    // v7.67 M5：最大化窗口只覆盖工作区（不含任务栏），提供显示器完整边界时不得误判为全屏
    const displayBounds = { x: 0, y: 0, width: 1920, height: 1080 };
    const maximized = buildObservationContext({
      ...base,
      foreground: {
        processName: 'Code.exe',
        rect: { x: 0, y: 0, width: 1920, height: 1040 },
        workAreaPhysical: workArea,
        boundsPhysical: displayBounds,
      },
    });
    expect(maximized.fullscreenKnown).toBe(true);
    expect(maximized.context.fullscreen).toBeUndefined();
    const realFullscreen = buildObservationContext({
      ...base,
      foreground: {
        processName: 'game.exe',
        rect: displayBounds,
        workAreaPhysical: workArea,
        boundsPhysical: displayBounds,
      },
    });
    expect(realFullscreen.context.fullscreen).toBe(true);

    const blocked = buildObservationContext({
      power: { locked: true, sleeping: false },
      privacy: true,
      userPaused: true,
      foreground: probe('Bitwarden.exe'),
    });
    expect(blocked.context).toEqual({
      locked: true,
      privacy: true,
      userPaused: true,
      sensitiveApp: true,
    });
  });
});
