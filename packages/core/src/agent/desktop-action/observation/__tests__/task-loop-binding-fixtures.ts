import type { UiaElement, WindowInfo } from '@wbfm/shared/schemas';

export const NOW = Date.now();

export function physicalRect(x: number, y: number, width: number, height: number) {
  return {
    space: 'physicalGlobal' as const, x, y, width, height,
    displayId: 'main', scaleFactor: 1, geometryVersion: 1, observedAt: NOW,
  };
}

export function win(): WindowInfo {
  return {
    handle: '100', title: '目标 - 记事本', processName: 'notepad', processId: 42,
    rect: { x: 10, y: 20, width: 800, height: 600 },
    spatialRect: physicalRect(10, 20, 800, 600), isForeground: true,
  };
}

export function element(): UiaElement {
  return {
    name: '保存', controlType: 'Button', automationId: 'save', runtimeId: '42.7.8',
    windowHandle: '100', processId: 42, rect: { x: 100, y: 120, width: 80, height: 40 },
    spatialRect: physicalRect(100, 120, 80, 40), interactable: true,
  };
}
