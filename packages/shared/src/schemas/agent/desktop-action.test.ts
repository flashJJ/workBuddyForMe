import { describe, expect, it } from 'vitest';
import {
  DESKTOP_ACTION_DEFAULTS, DESKTOP_ACTION_META, TRUSTED_ARG_FIELDS,
  type DesktopTrustedContext,
} from './desktop-action';
import { sha256Utf8 } from './desktop-action-hash';
import { ok, sha256 } from './__tests__/desktop-action-fixtures';

describe('DESKTOP_ACTION_DEFAULTS / TRUSTED_ARG_FIELDS / DESKTOP_ACTION_META 契约', () => {
  it('默认值单一来源常量', () => {
    expect(DESKTOP_ACTION_DEFAULTS).toEqual({
      mouseClickButton: 'left', mouseClickDouble: false, mouseScrollDx: 0, mouseScrollDy: 0, appLaunchArgs: [],
      browserTypeClear: false, browserReadMaxChars: 8000, browserObserveMaxElements: 80,
      browserOpenAllowDomains: [], browserOpenDenyDomains: [], screenSnapshotScope: 'fullscreen', uiaListMaxNodes: 200,
    });
    expect(Object.isFrozen(DESKTOP_ACTION_DEFAULTS)).toBe(true);
  });
  it('受信任字段 denylist 精确 16 项', () => {
    expect(TRUSTED_ARG_FIELDS).toEqual([
      'grantId', 'ticketId', 'approved', 'approvedBy', 'observationGeneration', 'policyHash', 'runGeneration',
      'runId', 'callId', 'attemptId', 'stopEpoch', 'argsHash', 'bodyHash', 'leaseUntil', 'allowDomains', 'denyDomains',
    ]);
  });
  it('meta 17 工具：6 读 + 11 写，写工具一律 danger（含 window_focus/browser_close）', () => {
    const entries = Object.entries(DESKTOP_ACTION_META);
    expect(entries).toHaveLength(17);
    expect(entries.filter(([, m]) => m.access === 'read')).toHaveLength(6);
    expect(entries.filter(([, m]) => m.access === 'write')).toHaveLength(11);
    for (const [name, m] of entries) {
      expect(m.toolName).toBe(name); expect(m.permission).toBe(m.access === 'read' ? 'read' : 'danger');
    }
    expect(DESKTOP_ACTION_META.window_focus).toMatchObject({ route: '/windows/focus', access: 'write', permission: 'danger' });
    expect(DESKTOP_ACTION_META.browser_close).toMatchObject({ route: '/browser/close', access: 'write', permission: 'danger' });
    expect(entries.map(([n, m]) => [n, m.route, m.access, m.permission])).toEqual([
      ['screen_snapshot', '/screen/snapshot', 'read', 'read'], ['window_list', '/windows/list', 'read', 'read'], ['uia_list', '/uia/list', 'read', 'read'],
      ['browser_read', '/browser/read', 'read', 'read'], ['browser_snapshot', '/browser/snapshot', 'read', 'read'], ['browser_observe', '/browser/observe', 'read', 'read'],
      ['mouse_move', '/input/mouse-move', 'write', 'danger'], ['mouse_click', '/input/mouse-click', 'write', 'danger'], ['mouse_scroll', '/input/mouse-scroll', 'write', 'danger'],
      ['keyboard_type', '/input/keyboard-type', 'write', 'danger'], ['keyboard_press', '/input/keyboard-press', 'write', 'danger'], ['window_focus', '/windows/focus', 'write', 'danger'],
      ['app_launch', '/app/launch', 'write', 'danger'], ['browser_open', '/browser/open', 'write', 'danger'], ['browser_click', '/browser/click', 'write', 'danger'],
      ['browser_type', '/browser/type', 'write', 'danger'], ['browser_close', '/browser/close', 'write', 'danger'],
    ]);
  });
});
describe('默认值单源、键序无关、canonical 与哈希', () => {
  it('省略 vs 显式默认产出同对象同 canonical 同 hash', () => {
    const cases: Array<[string, unknown, unknown, DesktopTrustedContext | null]> = [
      ['mouse_click', { x: 1, y: 2 }, { x: 1, y: 2, button: 'left', double: false }, null],
      ['mouse_scroll', {}, { dx: 0, dy: 0 }, null], ['screen_snapshot', {}, { scope: 'fullscreen' }, null],
      ['uia_list', {}, { maxNodes: 200 }, null], ['app_launch', { target: 'notepad' }, { target: 'notepad', args: [] }, null],
      ['browser_read', {}, { maxChars: 8000 }, { runId: 'r1' }], ['browser_observe', {}, { maxElements: 80 }, { runId: 'r1' }],
      ['browser_type', { selector: '#a', value: 'v' }, { selector: '#a', value: 'v', clear: false }, { runId: 'r1' }],
      ['browser_open', { url: 'https://a.com' }, { url: 'https://a.com' }, { runId: 'r1' }],
    ];
    for (const [tool, minimal, explicit, ctx] of cases) {
      const a = ok(tool, minimal, ctx);
      const b = ok(tool, explicit, ctx);
      expect(a.normalized).toEqual(b.normalized);
      expect(a.canonical).toBe(b.canonical);
      expect(a.argsHash).toBe(b.argsHash);
      expect(a.bodyHash).toBe(a.argsHash);
    }
    const open = ok('browser_open', { url: 'https://a.com' }, { runId: 'r1' });
    const openExplicit = ok('browser_open', { url: 'https://a.com' }, { runId: 'r1', policyDomains: { allow: [], deny: [] } });
    expect(open.canonical).toBe(openExplicit.canonical);
    expect([open.normalized.allowDomains, open.normalized.denyDomains]).toEqual([[], []]);
  });
  it('键序无关且 canonical 按键排序；JSON 文本参数与对象等价', () => {
    const a = ok('mouse_click', { y: 2, x: 1 });
    const b = ok('mouse_click', { x: 1, y: 2 });
    const c = ok('mouse_click', '{"y":2,"x":1}');
    expect(a.canonical).toBe('{"button":"left","double":false,"x":1,"y":2}');
    expect([c.canonical, c.argsHash, b.argsHash]).toEqual([a.canonical, a.argsHash, a.argsHash]);
  });
  it('argsHash === bodyHash === sha256(utf8(canonical))，与 node:crypto 交叉校验', () => {
    const samples = [
      ok('mouse_click', { x: 1, y: 2 }), ok('mouse_click', { x: -1000000, y: 1000000, button: 'middle', double: true }),
      ok('keyboard_type', { text: 'e\u0301 你好 😀' }),
      ok('browser_open', { url: 'https://a.com/path?q=1' }, { runId: 'run-1', policyDomains: { allow: ['a.com'], deny: ['b.com'] } }),
      ok('screen_snapshot', { scope: 'region', region: { x: 0, y: 0, width: 100, height: 50 } }),
    ];
    for (const sample of samples) {
      expect(sample.argsHash).toBe(sha256(sample.canonical));
      expect(sample.bodyHash).toBe(sample.argsHash); expect(sample.argsHash).toMatch(/^[a-f0-9]{64}$/);
    }
    expect(sha256Utf8('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Utf8('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    for (const text of ['', 'abc', '你好，世界', 'é😀', 'a'.repeat(200), '𝄞'.repeat(30)]) {
      expect(sha256Utf8(text)).toBe(sha256(text));
    }
  });
  it('normalized 顶层与嵌套冻结，默认数组每次独立克隆', () => {
    const a = ok('app_launch', { target: 'notepad' });
    const b = ok('app_launch', { target: 'notepad' });
    expect([Object.isFrozen(a.normalized), Object.isFrozen(a.normalized.args)]).toEqual([true, true]);
    expect(a.normalized.args).not.toBe(b.normalized.args);
    expect(Object.isFrozen(ok('browser_open', { url: 'https://a.com' }, { runId: 'r1' }).normalized.allowDomains)).toBe(true);
  });
});
