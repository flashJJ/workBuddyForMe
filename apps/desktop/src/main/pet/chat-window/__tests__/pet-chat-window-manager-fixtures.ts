import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { vi } from 'vitest';
import type { BrowserWindowConstructorOptions } from 'electron';
import {
  PetChatWindowManager,
  type PetChatWindowLike,
} from '../pet-chat-window-manager';
import type { PetChatWindowBounds, PetChatWindowState } from '../pet-chat-window-state';

const WORK_AREA = { x: 0, y: 0, width: 1920, height: 1040 };

export interface FakeWindow extends PetChatWindowLike {
  emit(event: string, ...args: unknown[]): void;
}

export function createFakeWindow(initial: PetChatWindowBounds): FakeWindow {
  const handlers = new Map<string, Array<() => void>>();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  type EventHandler = (...args: any[]) => void;
  const wcHandlers = new Map<string, EventHandler[]>();
  let actual = { ...initial };
  const add = (map: Map<string, EventHandler[]>, event: string, cb: EventHandler) => {
    const list = map.get(event) ?? [];
    list.push(cb);
    map.set(event, list);
  };
  const win: PetChatWindowLike = {
    webContents: {
      send: vi.fn(),
      setWindowOpenHandler: vi.fn(),
      on: (event: string, cb: EventHandler) => add(wcHandlers, event, cb),
    },
    isDestroyed: vi.fn(() => false),
    isMinimized: vi.fn(() => false),
    restore: vi.fn(),
    show: vi.fn(),
    focus: vi.fn(),
    minimize: vi.fn(),
    close: vi.fn(() => handlers.get('closed')?.forEach((cb) => cb())),
    destroy: vi.fn(() => handlers.get('closed')?.forEach((cb) => cb())),
    getBounds: vi.fn(() => ({ ...actual })),
    setBounds: vi.fn((next: PetChatWindowBounds) => {
      actual = { ...next };
    }),
    setAlwaysOnTop: vi.fn(),
    once: (event, cb) => add(handlers, event, cb),
    on: (event, cb) => add(handlers, event, cb),
  };
  return Object.assign(win, {
    emit(event: string, ...args: unknown[]) {
      handlers.get(event)?.forEach((cb) => cb());
      wcHandlers.get(event)?.forEach((cb) => cb(...args));
    },
  });
}

export function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'wbfm-pet-chat-'));
}

export function readState(dir: string): PetChatWindowState {
  return JSON.parse(
    fs.readFileSync(path.join(dir, 'pet-chat-window.json'), 'utf8'),
  ) as PetChatWindowState;
}

export function writeState(dir: string, patch: Partial<PetChatWindowState> = {}): void {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'pet-chat-window.json'),
    JSON.stringify({
      version: 2,
      bounds: { x: 100, y: 120, width: 420, height: 640 },
      pinned: false,
      muted: false,
      openOnLaunch: false,
      ...patch,
    }),
  );
}

export function createManager(overrides: Partial<ConstructorParameters<typeof PetChatWindowManager>[0]> = {}) {
  const main = {
    webContents: { send: vi.fn() },
    isMinimized: () => false,
    restore: vi.fn(),
    show: vi.fn(),
    hide: vi.fn(),
    focus: vi.fn(),
  };
  const dir = overrides.userDataDir ?? tempDir();
  const created: Array<{ win: FakeWindow; url: string }> = [];
  const factory = vi.fn((options: BrowserWindowConstructorOptions, url: string) => {
    const win = createFakeWindow({
      x: Number(options.x ?? 0),
      y: Number(options.y ?? 0),
      width: Number(options.width ?? 420),
      height: Number(options.height ?? 640),
    });
    created.push({ win, url });
    return win;
  });
  const manager = new PetChatWindowManager({
    userDataDir: dir,
    boot: { url: 'http://127.0.0.1:42337', token: 't' },
    isDev: false,
    getMainWindow: () => main,
    getWorkAreas: () => [WORK_AREA],
    getAnchorBounds: () => null,
    createWindow: factory,
    ...overrides,
  });
  return { manager, main, factory, created, dir };
}
