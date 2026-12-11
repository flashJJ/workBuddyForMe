import { describe, expect, it } from 'vitest';
import type { DisplayGeometry, UiaElement, WindowInfo } from '@wbfm/shared/schemas';
import { adaptPhysicalRect, adaptUiaElements, adaptWindows } from './spatial-rect-adapter';

const displays: DisplayGeometry[] = [
  {
    displayId: 'left', geometryVersion: 2, scaleFactor: 1.5,
    boundsPhysical: { x: -1920, y: 0, width: 1920, height: 1080 },
    workAreaPhysical: { x: -1920, y: 0, width: 1920, height: 1040 },
    boundsDip: { x: -1280, y: 0, width: 1280, height: 720 },
    isPrimary: false, observedAt: 100,
  },
  {
    displayId: 'main', geometryVersion: 2, scaleFactor: 1,
    boundsPhysical: { x: 0, y: 0, width: 2560, height: 1440 },
    workAreaPhysical: { x: 0, y: 0, width: 2560, height: 1400 },
    boundsDip: { x: 0, y: 0, width: 2560, height: 1440 },
    isPrimary: true, observedAt: 100,
  },
];

const rect = { x: -900, y: 100, width: 80, height: 30 };

describe('spatial rect adapters', () => {
  it('assigns a physical UIA rect to the negative-origin display', () => {
    const spatial = adaptPhysicalRect(rect, displays, 2, 1000);
    expect(spatial).toMatchObject({
      space: 'physicalGlobal', displayId: 'left', geometryVersion: 2,
      scaleFactor: 1.5, observedAt: 1000,
    });
  });

  it('fails closed for stale geometry or points outside all displays', () => {
    expect(adaptPhysicalRect(rect, displays, 1, 1000)).toBeNull();
    expect(adaptPhysicalRect({ ...rect, x: 9000 }, displays, 2, 1000)).toBeNull();
  });

  it('keeps original UIA/window fields and adds nullable spatial rect', () => {
    const uia = { name: 'OK', controlType: 'Button', automationId: 'ok', rect, interactable: true } as UiaElement;
    const window = { handle: '1', title: 'Test', processName: 'notepad', rect, isForeground: true } as WindowInfo;
    expect(adaptUiaElements([uia], displays, 2, 1000)[0]).toMatchObject({ name: 'OK', spatialRect: { displayId: 'left' } });
    expect(adaptWindows([window], displays, 2, 1000)[0]).toMatchObject({ handle: '1', spatialRect: { displayId: 'left' } });
  });
});
