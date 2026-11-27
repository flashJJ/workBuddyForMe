import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  start: vi.fn(),
  stop: vi.fn(),
  idleState: vi.fn(() => 'active'),
}));

vi.mock('electron', () => ({
  powerMonitor: {
    getSystemIdleTime: () => 0,
    getSystemIdleState: mocks.idleState,
  },
  screen: {
    getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }),
  },
  BrowserWindow: class {},
  app: {},
}));

vi.mock('./native-input', () => ({
  loadPetNativeInput: () => ({
    isAvailable: () => true,
    start: mocks.start,
    stop: mocks.stop,
  }),
}));

import { PetRuntime } from './runtime';
import { createFakePetWindow } from '../pet-test-fixtures';

function createRuntime(isOpen = true) {
  const { win } = createFakePetWindow();
  let tick: (() => void) | null = null;
  const runtime = new PetRuntime({
    userDataDir: 'C:/tmp/wbfm-test',
    getWindow: () => win,
    getMainWindow: () => null,
    isOpen: () => isOpen,
    getCursor: () => ({ x: 0, y: 0 }),
    getIdleSeconds: () => 0,
    isLocked: () => false,
    setInterval: (cb: () => void) => {
      tick = cb;
      return 1 as unknown as ReturnType<typeof setInterval>;
    },
    clearInterval: () => undefined,
  });
  return { runtime, win, tick: () => tick?.() };
}

function createDefaultRuntime() {
  const { win } = createFakePetWindow();
  let tick: (() => void) | null = null;
  const runtime = new PetRuntime({
    userDataDir: 'C:/tmp/wbfm-test',
    getWindow: () => win,
    getMainWindow: () => null,
    isOpen: () => true,
    getCursor: () => ({ x: 0, y: 0 }),
    setInterval: (cb: () => void) => {
      tick = cb;
      return 1 as unknown as ReturnType<typeof setInterval>;
    },
    clearInterval: () => undefined,
  });
  return { runtime, win, tick: () => tick?.() };
}

describe('PetRuntime（v5.7 键入钩子启停）', () => {
  beforeEach(() => {
    mocks.start.mockClear();
    mocks.stop.mockClear();
    mocks.idleState.mockClear();
  });

  it('默认锁屏检测使用 1s 阈值（Electron 45 的 0 会抛 Invalid time value）', () => {
    const { runtime, tick } = createDefaultRuntime();
    runtime.reportPresenceConfig({ enabled: true, sensitivity: 'balanced', typingEnabled: false });
    tick();
    expect(mocks.idleState).toHaveBeenCalledWith(1);
  });

  it('默认与 typingEnabled=false 时不启动原生钩子', () => {
    const { runtime, win } = createRuntime();
    runtime.onWindowAttached(win);
    expect(mocks.start).not.toHaveBeenCalled();
    runtime.reportPresenceConfig({ enabled: true, sensitivity: 'balanced', typingEnabled: false });
    expect(mocks.start).not.toHaveBeenCalled();
  });

  it('presence + typing 开启后启动；隐私/暂停/reset 停止', () => {
    const { runtime } = createRuntime();
    runtime.reportPresenceConfig({ enabled: true, sensitivity: 'balanced', typingEnabled: true });
    expect(mocks.start).toHaveBeenCalledTimes(1);

    runtime.reportPrivacy('manual');
    expect(mocks.stop).toHaveBeenCalledTimes(1);

    runtime.reportPrivacy('off');
    expect(mocks.start).toHaveBeenCalledTimes(2);

    runtime.togglePresencePause();
    expect(mocks.stop).toHaveBeenCalledTimes(2);

    runtime.togglePresencePause();
    expect(mocks.start).toHaveBeenCalledTimes(3);

    runtime.reset();
    expect(mocks.stop).toHaveBeenCalledTimes(3);
  });

  it('桌宠未打开时不启动', () => {
    const { runtime } = createRuntime(false);
    runtime.reportPresenceConfig({ enabled: true, sensitivity: 'balanced', typingEnabled: true });
    expect(mocks.start).not.toHaveBeenCalled();
  });
});
