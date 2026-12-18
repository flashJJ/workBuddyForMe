import { describe, expect, it } from 'vitest';
import {
  DESKTOP_ACTION_DEFAULTS,
  appLaunchArgsSchema,
  browserObserveRequestSchema,
  browserOpenRequestSchema,
  browserReadRequestSchema,
  browserTypeRequestSchema,
  mouseClickArgsSchema,
  mouseScrollArgsSchema,
  normalizeDesktopAction,
  uiaListArgsSchema,
} from '../../../index';

/** v7.10 R1-5：默认值仅 desktop-action.ts 单源；线缆 schema 严格且不补默认/不剥离未知字段 */
describe('桌面动作默认值单源与线缆严格 schema', () => {
  it('单一默认值常量稳定', () => {
    expect(DESKTOP_ACTION_DEFAULTS).toMatchObject({
      mouseClickButton: 'left', mouseClickDouble: false, mouseScrollDx: 0, mouseScrollDy: 0,
      appLaunchArgs: [], browserTypeClear: false, browserReadMaxChars: 8000,
      browserObserveMaxElements: 80, screenSnapshotScope: 'fullscreen', uiaListMaxNodes: 200,
    });
  });

  it('线缆 schema 缺默认字段时拒绝（不代填）', () => {
    expect(mouseClickArgsSchema.safeParse({ x: 1, y: 2 }).success).toBe(false);
    expect(mouseScrollArgsSchema.safeParse({}).success).toBe(false);
    expect(appLaunchArgsSchema.safeParse({ target: 'notepad' }).success).toBe(false);
    expect(uiaListArgsSchema.safeParse({}).success).toBe(false);
    expect(browserOpenRequestSchema.safeParse({ runId: 'r1', url: 'https://a.test' }).success).toBe(false);
    expect(browserReadRequestSchema.safeParse({ runId: 'r1' }).success).toBe(false);
    expect(browserTypeRequestSchema.safeParse({ runId: 'r1', selector: '#a', value: 'x' }).success).toBe(false);
    expect(browserObserveRequestSchema.safeParse({ runId: 'r1' }).success).toBe(false);
  });

  it('线缆 schema 显式默认值通过，未知字段拒绝（strict）', () => {
    expect(mouseClickArgsSchema.parse({ x: 1, y: 2, button: 'left', double: false })).toEqual({
      x: 1, y: 2, button: 'left', double: false,
    });
    expect(mouseClickArgsSchema.safeParse({ x: 1, y: 2, button: 'left', double: false, extra: 1 }).success)
      .toBe(false);
    expect(mouseScrollArgsSchema.parse({ dx: 0, dy: 0 })).toEqual({ dx: 0, dy: 0 });
    expect(appLaunchArgsSchema.parse({ target: 'notepad', args: [] })).toEqual({ target: 'notepad', args: [] });
    expect(uiaListArgsSchema.parse({ maxNodes: 200 })).toEqual({ maxNodes: 200 });
    expect(browserOpenRequestSchema.parse({
      runId: 'r1', url: 'https://a.test', allowDomains: [], denyDomains: [],
    })).toEqual({ runId: 'r1', url: 'https://a.test', allowDomains: [], denyDomains: [] });
    expect(browserReadRequestSchema.parse({ runId: 'r1', maxChars: 8000 }))
      .toEqual({ runId: 'r1', maxChars: 8000 });
    expect(browserTypeRequestSchema.parse({ runId: 'r1', selector: '#a', value: 'x', clear: false }))
      .toEqual({ runId: 'r1', selector: '#a', value: 'x', clear: false });
    expect(browserObserveRequestSchema.parse({ runId: 'r1', maxElements: 80 }))
      .toEqual({ runId: 'r1', maxElements: 80 });
  });

  it('normalizeDesktopAction 是默认值来源并与常量一致', () => {
    const click = normalizeDesktopAction('mouse_click', { x: 1, y: 2 });
    expect(click.ok).toBe(true);
    if (click.ok) {
      expect(click.normalized).toEqual({
        x: 1, y: 2, button: DESKTOP_ACTION_DEFAULTS.mouseClickButton,
        double: DESKTOP_ACTION_DEFAULTS.mouseClickDouble,
      });
    }
    const scroll = normalizeDesktopAction('mouse_scroll', {});
    expect(scroll.ok && scroll.normalized).toEqual({
      dx: DESKTOP_ACTION_DEFAULTS.mouseScrollDx, dy: DESKTOP_ACTION_DEFAULTS.mouseScrollDy,
    });
    const launch = normalizeDesktopAction('app_launch', { target: 'notepad' });
    expect(launch.ok && launch.normalized).toEqual({ target: 'notepad', args: [] });
    const snap = normalizeDesktopAction('screen_snapshot', {});
    expect(snap.ok && snap.normalized).toEqual({ scope: DESKTOP_ACTION_DEFAULTS.screenSnapshotScope });
    const uia = normalizeDesktopAction('uia_list', {});
    expect(uia.ok && uia.normalized).toEqual({ maxNodes: DESKTOP_ACTION_DEFAULTS.uiaListMaxNodes });
    const read = normalizeDesktopAction('browser_read', {}, { runId: 'r1' });
    expect(read.ok && read.normalized).toEqual({
      runId: 'r1', maxChars: DESKTOP_ACTION_DEFAULTS.browserReadMaxChars,
    });
    const observe = normalizeDesktopAction('browser_observe', {}, { runId: 'r1' });
    expect(observe.ok && observe.normalized).toEqual({
      runId: 'r1', maxElements: DESKTOP_ACTION_DEFAULTS.browserObserveMaxElements,
    });
  });
});
