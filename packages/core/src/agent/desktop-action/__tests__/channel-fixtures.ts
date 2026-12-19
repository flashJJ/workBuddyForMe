import { vi } from 'vitest';
import type {
  BrowserObserveResponse,
  BrowserReadResponse,
  UiaElement,
  UiaListResponse,
  WindowInfo,
  WindowListResponse,
} from '@wbfm/shared/schemas';
import {
  NOW as GUARD_NOW,
  displaysSnapshot,
  physicalRect,
} from '../../../tools/computer/target-guard/__tests__/target-guard-fixtures';
import type { DesktopActionReadOnlyChannel } from '../readonly-ports';

/** 与 Task 3 目标夹具共用时间/矩形/显示几何（目标过期于 10_000，GUARD_NOW=5_000） */
export const CHANNEL_NOW = GUARD_NOW;
export const CHANNEL_RECT = physicalRect;

export function makeChannelWindow(overrides: Partial<WindowInfo> = {}): WindowInfo {
  return {
    handle: '100',
    title: '目标窗口',
    processName: 'notepad.exe',
    processId: 42,
    rect: { x: -1800, y: 100, width: 80, height: 40 },
    spatialRect: physicalRect,
    isForeground: true,
    isMinimized: false,
    ...overrides,
  };
}

export function makeChannelUiaElement(overrides: Partial<UiaElement> = {}): UiaElement {
  return {
    name: '保存',
    controlType: 'Button',
    automationId: '',
    runtimeId: 'btn-1',
    processId: 42,
    windowHandle: '100',
    rect: { x: -1800, y: 100, width: 80, height: 40 },
    spatialRect: physicalRect,
    interactable: true,
    occlusion: 'visible',
    isOffscreen: false,
    virtualized: false,
    ...overrides,
  };
}

export function makeBrowserObserveResponse(
  overrides: Partial<BrowserObserveResponse> = {},
): BrowserObserveResponse {
  return {
    ok: true,
    domain: '127.0.0.1',
    urlHash: 'hash-done',
    frameId: 'frame-1',
    pageGeneration: 3,
    coordinateMapping: 'screen',
    elements: [
      {
        elementRef: 'el-5',
        role: 'button',
        name: '提交',
        textSummary: '提交',
        rect: { x: 0, y: 0, width: 80, height: 30 },
        visible: true,
        spatialRect: physicalRect,
      },
      {
        elementRef: 'el-6',
        role: 'text',
        name: '结果',
        textSummary: '提交成功',
        rect: { x: 0, y: 40, width: 120, height: 20 },
        visible: true,
        spatialRect: physicalRect,
      },
    ],
    ...overrides,
  };
}

export function makeBrowserReadResponse(overrides: Partial<BrowserReadResponse> = {}): BrowserReadResponse {
  return {
    ok: true,
    domain: '127.0.0.1',
    urlHash: 'hash-done',
    title: '本地表单',
    text: '提交成功',
    ...overrides,
  };
}

export interface FakeReadOnlyChannelFixture {
  channel: DesktopActionReadOnlyChannel;
  mocks: {
    windowList: ReturnType<typeof vi.fn>;
    uiaList: ReturnType<typeof vi.fn>;
    browserObserve: ReturnType<typeof vi.fn>;
    browserRead: ReturnType<typeof vi.fn>;
    displaysList: ReturnType<typeof vi.fn>;
  };
  /** 写入类路由探针：类型层不可达且运行期断言 0 调用 */
  writeSpies: Record<string, ReturnType<typeof vi.fn>>;
}

export function createFakeReadOnlyChannel(): FakeReadOnlyChannelFixture {
  const windowList = vi.fn(async (): Promise<WindowListResponse> => ({
    windows: [
      makeChannelWindow(),
      makeChannelWindow({ handle: '200', title: '同名干扰项', processId: 99, isForeground: false }),
    ],
  }));
  const uiaList = vi.fn(async (): Promise<UiaListResponse> => ({
    windowTitle: '目标窗口',
    windowHandle: '100',
    totalNodes: 2,
    elements: [makeChannelUiaElement(), makeChannelUiaElement({ name: '取消', runtimeId: 'btn-2' })],
  }));
  const browserObserve = vi.fn(async () => makeBrowserObserveResponse());
  const browserRead = vi.fn(async () => makeBrowserReadResponse());
  const displaysList = vi.fn(async () => displaysSnapshot);
  const channel: DesktopActionReadOnlyChannel = {
    windowList,
    uiaList,
    browserObserve,
    browserRead,
    displaysList,
  };
  const writeSpies = {
    mouseClick: vi.fn(),
    keyboardType: vi.fn(),
    windowFocus: vi.fn(),
    appLaunch: vi.fn(),
    browserOpen: vi.fn(),
    browserClick: vi.fn(),
    browserType: vi.fn(),
    browserClose: vi.fn(),
  };
  return {
    channel,
    mocks: { windowList, uiaList, browserObserve, browserRead, displaysList },
    writeSpies,
  };
}
