import { describe, expect, it } from 'vitest';
import type { DisplayGeometrySnapshot } from '@wbfm/shared/schemas';
import {
  buildBrowserObserveScript,
  isLargeDomSignatureChange,
  normalizeRawObservation,
  type RawBrowserObservation,
} from './browser-observe';
import { isSensitiveFieldDescriptor } from './browser-guard';
import { buildBrowserObservation, mapViewportRectToSpatial } from './browser-observe-map';

const geometry: DisplayGeometrySnapshot = {
  geometryVersion: 3,
  observedAt: 1000,
  displays: [{
    displayId: 'left', geometryVersion: 3, scaleFactor: 1.5,
    boundsPhysical: { x: -1920, y: 0, width: 1920, height: 1080 },
    workAreaPhysical: { x: -1920, y: 0, width: 1920, height: 1040 },
    boundsDip: { x: -1280, y: 0, width: 1280, height: 720 },
    isPrimary: false, observedAt: 1000,
  }, {
    displayId: 'main', geometryVersion: 3, scaleFactor: 1.25,
    boundsPhysical: { x: 0, y: 0, width: 1600, height: 900 },
    workAreaPhysical: { x: 0, y: 0, width: 1600, height: 860 },
    boundsDip: { x: 0, y: 0, width: 1280, height: 720 },
    isPrimary: true, observedAt: 1000,
  }],
};

const raw: RawBrowserObservation = {
  dpr: 1.5,
  scroll: { x: 0, y: 120 },
  viewport: { width: 800, height: 600 },
  signature: '20:2:100',
  iframes: 1,
  canvases: 2,
  shadowRoots: 3,
  elements: [
    {
      role: 'button', name: '提交', textSummary: '提交', visible: true,
      rect: { x: 10, y: 20, width: 100, height: 30 }, weakPath: '0/1/2',
    },
    {
      role: 'heading', name: '标题', visible: false,
      rect: { x: 0, y: 0, width: 0, height: 0 }, weakPath: '0/1/3',
    },
  ],
  truncated: false,
};

function mapInput(overrides: Partial<Parameters<typeof mapViewportRectToSpatial>[1]> = {}) {
  return {
    contentBoundsDip: { x: -1280, y: 0, width: 800, height: 600 },
    windowVisible: true,
    zoomFactor: 1,
    devicePixelRatio: 1.5,
    geometry,
    now: 2000,
    ...overrides,
  };
}

describe('browser observe normalization', () => {
  it('清洗名称/文本并按上限截断，非法结构整包拒绝', () => {
    const normalized = normalizeRawObservation({
      ...raw,
      elements: [{
        role: ' BUTTON ', name: ` 保存\n  ${'x'.repeat(200)}`, textSummary: 'y'.repeat(300),
        rect: { x: 1, y: 2, width: 3, height: 4 }, visible: true, weakPath: 'p', disabled: false,
      }],
    });
    expect(normalized).not.toBeNull();
    expect(normalized!.elements[0]).toMatchObject({ role: 'button', disabled: false });
    expect(normalized!.elements[0]!.name.length).toBe(120);
    expect(normalized!.elements[0]!.textSummary!.length).toBe(160);
    for (const bad of [null, {}, { ...raw, elements: 'oops' },
      { ...raw, elements: [{ ...raw.elements[0], rect: { x: 0, y: 0, width: -1, height: 1 } }] },
      { ...raw, iframes: -1 }]) {
      expect(normalizeRawObservation(bad)).toBeNull();
    }
  });

  it('仅元素数/主体子节点/正文长度大幅变化才视为大变更', () => {
    expect(isLargeDomSignatureChange(null, '20:2:100')).toBe(false);
    expect(isLargeDomSignatureChange('20:2:100', '25:3:150')).toBe(false);
    expect(isLargeDomSignatureChange('20:2:100', '50:2:100')).toBe(true);
    expect(isLargeDomSignatureChange('20:2:100', '20:7:100')).toBe(true);
    expect(isLargeDomSignatureChange('20:2:100', '20:2:600')).toBe(true);
    expect(isLargeDomSignatureChange('bad', '20:2:100')).toBe(true);
  });

  it('注入脚本只读：不点击/聚焦/写值/导航，并夹紧元素上限', () => {
    const script = buildBrowserObserveScript(999);
    expect(script).toContain('const maxElements = 200;');
    expect(script).toContain('getBoundingClientRect');
    expect(script).toContain('aria-label');
    expect(script).toContain('getComputedStyle');
    for (const forbidden of [
      '.click(', '.focus(', 'dispatchEvent', '.submit(', '.value', 'document.write',
      'location.href', 'location.assign', 'window.open(', '.innerHTML =',
    ]) expect(script).not.toContain(forbidden);
    expect(buildBrowserObserveScript(0)).toContain('const maxElements = 1;');
  });

  it('v7.38 P0-4：敏感字段判定与观察遮罩透传 masked', () => {
    expect(isSensitiveFieldDescriptor({ tagName: 'INPUT', type: 'password' })).toBe(true);
    expect(isSensitiveFieldDescriptor({ tagName: 'input', autocomplete: 'cc-number' })).toBe(true);
    expect(isSensitiveFieldDescriptor({ tagName: 'INPUT', autocomplete: 'one-time-code' })).toBe(true);
    expect(isSensitiveFieldDescriptor({ tagName: 'INPUT', name: 'user_password' })).toBe(true);
    expect(isSensitiveFieldDescriptor({ tagName: 'INPUT', id: 'credit-card-number' })).toBe(true);
    expect(isSensitiveFieldDescriptor({ tagName: 'INPUT', name: 'email', type: 'email' })).toBe(false);
    expect(isSensitiveFieldDescriptor({ tagName: 'TEXTAREA', name: 'password' })).toBe(false);

    const script = buildBrowserObserveScript(10);
    expect(script).toContain('isSensitive');
    expect(script).toContain('[已遮罩]');
    expect(script).toContain('masked: true');

    const normalized = normalizeRawObservation({
      ...raw,
      elements: [{
        role: 'textbox', name: '[已遮罩]', masked: true, visible: true,
        rect: { x: 1, y: 2, width: 3, height: 4 }, weakPath: '0/1/4',
      }],
    });
    expect(normalized).not.toBeNull();
    expect(normalized!.elements[0]).toMatchObject({ name: '[已遮罩]', masked: true });
    expect(normalizeRawObservation({
      ...raw,
      elements: [{ ...raw.elements[0], masked: 'yes' }],
    })).toBeNull();

    const built = buildBrowserObservation(raw, {
      maxElements: 5, frameId: 'main', pageGeneration: 1, runId: 'run-1', urlHash: 'url-a',
      now: 2000, contentBoundsDip: null, windowVisible: false, zoomFactor: 1, geometry: null,
    });
    expect(built.elements[0]!.masked).toBeUndefined();
    const maskedBuilt = buildBrowserObservation(normalized!, {
      maxElements: 5, frameId: 'main', pageGeneration: 1, runId: 'run-1', urlHash: 'url-a',
      now: 2000, contentBoundsDip: null, windowVisible: false, zoomFactor: 1, geometry: null,
    });
    expect(maskedBuilt.elements[0]).toMatchObject({ name: '[已遮罩]', masked: true });
  });
});

describe('browser observe coordinate mapping', () => {
  it('CSS 视口矩形按 contentBounds DIP 与 zoom 映射到负原点副屏；DPI/缩放不一致拒绝', () => {
    const rect = { x: 10, y: 20, width: 100, height: 30 };
    expect(mapViewportRectToSpatial(rect, mapInput())).toEqual({
      space: 'dipGlobal', x: -1270, y: 20, width: 100, height: 30,
      displayId: 'left', scaleFactor: 1.5, geometryVersion: 3, observedAt: 2000,
    });
    const zoomed = mapViewportRectToSpatial(rect, mapInput({
      zoomFactor: 1.25, devicePixelRatio: 1.875,
    }));
    expect(zoomed).toMatchObject({ x: -1267.5, y: 25, width: 125, height: 37.5 });
    expect(mapViewportRectToSpatial(rect, mapInput({ devicePixelRatio: 1 }))).toBeNull();
    expect(mapViewportRectToSpatial(rect, mapInput({ windowVisible: false }))).toBeNull();
    expect(mapViewportRectToSpatial(rect, mapInput({
      geometry: { ...geometry, geometryVersion: 4 },
    }))).toBeNull();
    expect(mapViewportRectToSpatial(rect, mapInput({
      contentBoundsDip: { x: -1280, y: 0, width: 2000, height: 600 },
    }))).toBeNull();
    expect(mapViewportRectToSpatial({ ...rect, width: 0 }, mapInput())).toBeNull();
    expect(mapViewportRectToSpatial({ ...rect, x: 1200 }, mapInput())).toBeNull();
  });

  it('组装观察：稳定弱引用、屏幕/dom-only、滚动后坐标更新与截断', () => {
    const base = {
      frameId: 'main', pageGeneration: 4, runId: 'run-1', urlHash: 'url-a',
      now: 2000, contentBoundsDip: { x: -1280, y: 0, width: 800, height: 600 },
      windowVisible: true, zoomFactor: 1, geometry,
    };
    const built = buildBrowserObservation(raw, { ...base, maxElements: 1 });
    expect(built.coordinateMapping).toBe('screen');
    expect(built.truncated).toBe(true);
    expect(built.elements).toHaveLength(1);
    expect(built.elements[0]).toMatchObject({
      role: 'button', name: '提交', visible: true,
      spatialRect: { x: -1270, y: 20, displayId: 'left', space: 'dipGlobal' },
    });
    expect(built.elements[0]!.elementRef).toMatch(/^g4:[a-f0-9]{16}$/);
    expect(built.gaps).toEqual({ iframes: 1, canvases: 2, shadowRoots: 3 });

    const scrolled = buildBrowserObservation({
      ...raw, scroll: { x: 0, y: 300 },
      elements: [{ ...raw.elements[0]!, rect: { x: 10, y: 50, width: 100, height: 30 } }],
    }, { ...base, maxElements: 5 });
    expect(scrolled.elements[0]!.elementRef).toBe(built.elements[0]!.elementRef);
    expect(scrolled.elements[0]!.spatialRect?.y).toBe(50);

    const nextGen = buildBrowserObservation(raw, { ...base, pageGeneration: 5, maxElements: 5 });
    expect(nextGen.elements[0]!.elementRef).not.toBe(built.elements[0]!.elementRef);
    const rebuiltSession = buildBrowserObservation(raw, {
      ...base, runId: 'run-2', urlHash: 'url-b', maxElements: 5,
    });
    expect(rebuiltSession.elements[0]!.elementRef).not.toBe(built.elements[0]!.elementRef);

    const domOnly = buildBrowserObservation(raw, {
      ...base, maxElements: 5,
      contentBoundsDip: null, windowVisible: false, geometry: null,
    });
    expect(domOnly.coordinateMapping).toBe('dom-only');
    expect(domOnly.elements[0]!.spatialRect).toBeNull();
    expect(domOnly.elements[1]).toMatchObject({ visible: false, spatialRect: null });
  });
});
