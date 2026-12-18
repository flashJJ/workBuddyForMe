import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  DESKTOP_ACTION_DEFAULTS, DESKTOP_ACTION_META, TRUSTED_ARG_FIELDS, normalizeDesktopAction,
  type DesktopTrustedContext, type NormalizedDesktopAction,
} from './desktop-action';
import { sha256Utf8 } from './desktop-action-hash';
const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');
const BROWSER_TOOLS = [
  'browser_open', 'browser_read', 'browser_snapshot', 'browser_observe', 'browser_click', 'browser_type', 'browser_close',
] as const;
const MINIMAL_VALID: Record<string, Record<string, unknown>> = {
  screen_snapshot: {}, window_list: {}, uia_list: {}, mouse_move: { x: 1, y: 2 }, mouse_click: { x: 1, y: 2 },
  mouse_scroll: {}, keyboard_type: { text: 'a' }, keyboard_press: { keys: ['enter'] }, window_focus: { title: 'w' },
  app_launch: { target: 'notepad' }, browser_open: { url: 'https://example.com' }, browser_read: {},
  browser_snapshot: {}, browser_observe: {}, browser_click: { selector: '#a' },
  browser_type: { selector: '#a', value: 'v' }, browser_close: {},
};
const ctxFor = (tool: string): DesktopTrustedContext | null => (BROWSER_TOOLS.includes(tool as never) ? { runId: 'r1' } : null);
function ok(toolName: string, rawArgs: unknown, trustedContext?: DesktopTrustedContext | null): NormalizedDesktopAction {
  const result = normalizeDesktopAction(toolName, rawArgs, trustedContext);
  if (!result.ok) throw new Error(`期望成功但失败：${result.errorCode} ${result.message}`);
  return result;
}
function failResult(toolName: string, rawArgs: unknown, trustedContext?: DesktopTrustedContext | null) {
  const result = normalizeDesktopAction(toolName, rawArgs, trustedContext);
  if (result.ok) throw new Error(`期望失败但成功：${toolName} ${String(rawArgs)}`);
  expect(result.message.length).toBeGreaterThan(0);
  expect('normalized' in result).toBe(false);
  return result;
}
const expectFail = (tool: string, raw: unknown, code: string, ctx?: DesktopTrustedContext | null): void => {
  expect(failResult(tool, raw, ctx).errorCode).toBe(code);
};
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
describe('未知工具与严格 JSON 解析', () => {
  it.each(['foo', 'Mouse_Click', '', 'constructor', '__proto__', 'toString'])('未知工具 %s → unknown_tool', (tool) => {
    expectFail(tool, {}, 'unknown_tool');
  });
  it.each([
    '', '   ', '[]', '[{}]', 'null', '123', '"str"', '{', '{"x":1', '{"x":1,}', '{"x":}', '{"x":1} trailing',
    '{"x":1}{', "{'x':1}", '{"x":01}', '{"x":.5}', '{"x":1.}', '{"x":1e}', '{"x":"\\x"}', '{"x":"\\u12G4"}',
    '{"x":tru}', '{"x":"a\nb"}', '{"x":1 2}',
  ])('非法 JSON 文本 %j → invalid_json', (text) => expectFail('mouse_move', text, 'invalid_json'));
  it('重复键（顶层/嵌套/数组内/任意深度）→ duplicate_json_key；嵌套受信任字段仍拒绝', () => {
    expectFail('mouse_move', '{"x":1,"x":2}', 'duplicate_json_key');
    expectFail('mouse_move', '{"x":1,"x":2,"y":3}', 'duplicate_json_key');
    expectFail('screen_snapshot', '{"scope":"region","region":{"x":0,"y":0,"width":1,"width":2,"height":1}}', 'duplicate_json_key');
    expectFail('mouse_move', '{"nested":{"a":[{"k":1,"k":2}]}}', 'duplicate_json_key');
    expectFail('mouse_move', '{"x":1,"y":2,"nested":{"deep":{"runId":"r"}}}', 'trusted_field_injected');
  });
  it('非 plain object 的 rawArgs → invalid_args', () => {
    class Box { x = 1; y = 2; }
    for (const raw of [null, undefined, [], [{}], 123, true, new Date(), new Box(), new Map(), () => 1]) {
      expectFail('mouse_move', raw, 'invalid_args');
    }
    expectFail('mouse_move', { x: 1, y: undefined }, 'invalid_args');
    expectFail('mouse_move', { x: 1, y: 2, extra: new Date() }, 'invalid_args');
    const cyclic: Record<string, unknown> = { x: 1 }; cyclic.y = cyclic;
    expectFail('mouse_move', cyclic, 'invalid_args');
  });
});
describe('不可信 rawArgs 注入受信任字段一律拒绝（含嵌套，不静默剥离）', () => {
  it.each([...TRUSTED_ARG_FIELDS])('顶层字段 %s → trusted_field_injected', (field) => {
    expectFail('window_list', { [field]: 'x' }, 'trusted_field_injected');
    expectFail('mouse_click', JSON.stringify({ x: 1, y: 2, [field]: 'x' }), 'trusted_field_injected');
  });
  it('嵌套对象/数组与 browser 专属字段同样拒绝', () => {
    expectFail('screen_snapshot', { scope: 'region', region: { x: 0, y: 0, width: 1, height: 1, approved: true } }, 'trusted_field_injected');
    expectFail('keyboard_press', { keys: [{ runId: 'r' }] }, 'trusted_field_injected');
    expectFail('browser_open', { url: 'https://a.com', allowDomains: [] }, 'trusted_field_injected', { runId: 'r1' });
    expectFail('browser_open', { url: 'https://a.com', denyDomains: [] }, 'trusted_field_injected', { runId: 'r1' });
    expectFail('browser_open', { url: 'https://a.com', runId: 'r1' }, 'trusted_field_injected');
    expectFail('browser_read', { runId: 'r1', maxChars: 10 }, 'trusted_field_injected');
  });
});
describe('trustedContext 声明范围注入与未消费 fail-closed', () => {
  it('browser_open 注入 runId 与 policyDomains 并进入 canonical/hash', () => {
    const base = ok('browser_open', { url: 'https://a.com' }, { runId: 'r1' });
    expect(base.normalized).toEqual({ allowDomains: [], denyDomains: [], runId: 'r1', url: 'https://a.com' });
    expect(base.canonical).toBe('{"allowDomains":[],"denyDomains":[],"runId":"r1","url":"https://a.com"}');
    expect(base.argsHash).toBe(sha256(base.canonical));
    const withDomains = ok('browser_open', { url: 'https://a.com' }, { runId: 'r1', policyDomains: { allow: ['a.com'], deny: ['bad.com'] } });
    expect([withDomains.normalized.allowDomains, withDomains.normalized.denyDomains]).toEqual([['a.com'], ['bad.com']]);
    expect(withDomains.canonical).toContain('"allowDomains":["a.com"]');
    expect(withDomains.argsHash).not.toBe(base.argsHash);
    expect(ok('browser_open', { url: 'https://a.com' }, { runId: 'r2' }).argsHash).not.toBe(base.argsHash);
  });
  it('browser_* 的 runId 注入；缺失/非法 → invalid_args', () => {
    for (const tool of BROWSER_TOOLS) {
      expect(ok(tool, MINIMAL_VALID[tool], { runId: 'run-9' }).normalized.runId).toBe('run-9');
      expectFail(tool, MINIMAL_VALID[tool], 'invalid_args'); expectFail(tool, MINIMAL_VALID[tool], 'invalid_args', null);
      expectFail(tool, MINIMAL_VALID[tool], 'invalid_args', {}); expectFail(tool, MINIMAL_VALID[tool], 'invalid_args', { runId: '' });
      expectFail(tool, MINIMAL_VALID[tool], 'invalid_args', { runId: 123 as unknown as string });
    }
  });
  it('policyDomains 非法 → invalid_args；边界合法值通过', () => {
    const url = { url: 'https://a.com' };
    const badContexts = [
      { runId: 'r1', policyDomains: null }, { runId: 'r1', policyDomains: [] },
      { runId: 'r1', policyDomains: { allow: 'a.com', deny: [] } }, { runId: 'r1', policyDomains: { allow: [], deny: 'b.com' } },
      { runId: 'r1', policyDomains: { allow: [] } }, { runId: 'r1', policyDomains: { allow: [], deny: [], extra: true } },
      { runId: 'r1', policyDomains: { allow: ['x'.repeat(201)], deny: [] } },
      { runId: 'r1', policyDomains: { allow: Array(101).fill('a'), deny: [] } },
      { runId: 'r1', policyDomains: { allow: [1], deny: [] } },
    ];
    for (const ctx of badContexts) expectFail('browser_open', url, 'invalid_args', ctx as DesktopTrustedContext);
    const maxOk = ok('browser_open', url, { runId: 'r1', policyDomains: { allow: Array(100).fill('x'.repeat(200)), deny: ['b.com'] } });
    expect(maxOk.normalized.allowDomains).toHaveLength(100);
  });
  it('未消费 trustedContext 字段 → trusted_context_unconsumed 且不入 normalized', () => {
    for (const tool of ['screen_snapshot', 'window_list', 'uia_list']) {
      for (const ctx of [{ runId: 'r1' }, { policyDomains: { allow: [], deny: [] } }, { other: 1 }]) {
        const failed = failResult(tool, MINIMAL_VALID[tool], ctx as DesktopTrustedContext);
        expect(failed.errorCode).toBe('trusted_context_unconsumed');
        expect('canonical' in failed || 'argsHash' in failed).toBe(false);
      }
      expect(ok(tool, MINIMAL_VALID[tool], {}).argsHash).toBe(ok(tool, MINIMAL_VALID[tool]).argsHash);
      expect(ok(tool, MINIMAL_VALID[tool]).normalized.runId).toBeUndefined();
    }
    for (const tool of Object.keys(MINIMAL_VALID).filter((t) => !BROWSER_TOOLS.includes(t as never))) {
      expectFail(tool, MINIMAL_VALID[tool], 'trusted_context_unconsumed', { runId: 'r1' });
    }
    expect(failResult('browser_read', {}, { runId: 'r1', policyDomains: { allow: [], deny: [] } }).errorCode).toBe('trusted_context_unconsumed');
    expect(failResult('browser_read', {}, { runId: 'r1', extra: 1 } as unknown as DesktopTrustedContext).errorCode).toBe('trusted_context_unconsumed');
    expectFail('browser_open', { url: 'https://a.com' }, 'trusted_context_unconsumed', { runId: 'r1', extra: 1 } as unknown as DesktopTrustedContext);
    const read = ok('browser_read', { maxChars: 100 }, { runId: 'r1' });
    expect(read.normalized).toEqual({ maxChars: 100, runId: 'r1' }); expect(read.normalized.allowDomains).toBeUndefined();
  });
  it('trustedContext 非 plain object → invalid_args（null/undefined 视为未提供）', () => {
    class Ctx { runId = 'r1'; }
    for (const ctx of [[], 'r1', 42, true, new Date(), new Ctx(), () => 'r1']) {
      expectFail('screen_snapshot', {}, 'invalid_args', ctx as unknown as DesktopTrustedContext);
      expectFail('browser_read', {}, 'invalid_args', ctx as unknown as DesktopTrustedContext);
    }
    expect(ok('screen_snapshot', {}, null).normalized).toEqual({ scope: 'fullscreen' });
  });
});
describe('严格 schema、数值/枚举/文本边界与 Unicode', () => {
  it.each([
    ['mouse_move', { x: 1, y: 2, z: 3 }], ['mouse_move', { X: 1, Y: 2 }], ['mouse_click', { x: 1, y: 2, button: 'Left' }],
    ['mouse_click', { x: 1, y: 2, button: 'primary' }], ['mouse_click', { x: 1, y: 2, clickCount: 2 }],
    ['screen_snapshot', { scope: 'FullScreen' }], ['screen_snapshot', { scope: 'window' }], ['screen_snapshot', { scope: 'region' }],
    ['screen_snapshot', { scope: 'region', region: { x: -1, y: 0, width: 1, height: 1 } }],
    ['screen_snapshot', { scope: 'region', region: { x: 0, y: 0, width: 0, height: 1 } }],
    ['screen_snapshot', { scope: 'region', region: { x: 0, y: 0, width: 1.5, height: 1 } }],
    ['screen_snapshot', { scope: 'fullscreen', extra: 1 }], ['window_list', { a: 1 }], ['uia_list', { windowTitle: '' }],
    ['uia_list', { maxNodes: 0 }], ['uia_list', { maxNodes: 501 }], ['uia_list', { windowHandle: '0' }],
    ['uia_list', { windowHandle: 'abc' }], ['uia_list', { windowHandle: '00' }], ['uia_list', { windowHandle: '1'.repeat(33) }],
    ['uia_list', { windowHandle: '9007199254740993' }], ['window_focus', {}], ['window_focus', { title: '' }],
    ['window_focus', { handle: '' }], ['keyboard_press', { keys: [] }], ['keyboard_press', { keys: ['Control'] }],
    ['keyboard_press', { keys: ['enter', 'enter', 'enter', 'enter', 'enter', 'enter'] }],
    ['keyboard_type', { text: '' }], ['keyboard_type', { text: 'a'.repeat(4001) }], ['app_launch', { target: '' }],
    ['app_launch', { target: 'x'.repeat(261) }], ['app_launch', { target: 'a', args: Array(9).fill('x') }],
    ['app_launch', { target: 'a', args: ['x'.repeat(261)] }], ['browser_open', { url: '' }],
    ['browser_open', { url: 'x'.repeat(2049) }], ['browser_click', {}], ['browser_click', { selector: '' }],
    ['browser_click', { selector: 'x'.repeat(501) }], ['browser_type', { selector: '#a' }],
    ['browser_type', { selector: '#a', value: '' }], ['browser_type', { value: 'v' }],
    ['browser_type', { selector: '#a', value: 'x'.repeat(4001) }], ['mouse_click', { x: 1, y: 2, double: 'true' }],
    ['mouse_click', { x: 1, y: 2, double: 1 }], ['browser_type', { selector: '#a', value: 'v', clear: 'false' }],
    ['browser_type', { selector: '#a', value: 'v', clear: 1 }],
  ])('非法参数被拒：%s %j', (tool, raw) => {
    expectFail(tool as string, raw, 'invalid_args', ctxFor(tool as string));
  });
  it.each([
    ['mouse_move', { x: 1.5, y: 0 }], ['mouse_move', { x: '1', y: 0 }], ['mouse_move', { x: Number.NaN, y: 0 }],
    ['mouse_move', { x: Number.POSITIVE_INFINITY, y: 0 }], ['mouse_move', { x: Number.NEGATIVE_INFINITY, y: 0 }],
    ['mouse_move', { x: Number.MAX_SAFE_INTEGER + 1, y: 0 }], ['mouse_move', { x: 1_000_001, y: 0 }],
    ['mouse_move', { x: -1_000_001, y: 0 }], ['mouse_scroll', { dx: 100_001 }], ['mouse_scroll', { dy: -100_001 }],
    ['mouse_scroll', { dx: 1.5 }], ['mouse_scroll', { dx: '0' }], ['browser_read', { maxChars: 0 }],
    ['browser_read', { maxChars: 20_001 }], ['browser_read', { maxChars: 1.5 }], ['browser_read', { maxChars: '8000' }],
    ['browser_observe', { maxElements: 0 }], ['browser_observe', { maxElements: 201 }],
    ['browser_read', { maxChars: Number.NaN }],
  ])('数值必须有限安全整数且范围内：%s %j', (tool, raw) => {
    expectFail(tool as string, raw, 'invalid_args', ctxFor(tool as string));
  });
  it('边界合法值通过', () => {
    expect(ok('mouse_move', { x: 1_000_000, y: -1_000_000 }).normalized).toEqual({ x: 1_000_000, y: -1_000_000 });
    expect(ok('mouse_scroll', { dx: 100_000, dy: -100_000 }).normalized).toEqual({ dx: 100_000, dy: -100_000 });
    expect(ok('browser_read', { maxChars: 1 }, { runId: 'r' }).normalized.maxChars).toBe(1);
    expect(ok('browser_read', { maxChars: 20_000 }, { runId: 'r' }).normalized.maxChars).toBe(20_000);
    expect(ok('browser_observe', { maxElements: 200 }, { runId: 'r' }).normalized.maxElements).toBe(200); expect(ok('uia_list', { maxNodes: 500 }).normalized.maxNodes).toBe(500);
    expect(ok('uia_list', { windowHandle: '4294967295', windowTitle: 'x' }).normalized.windowHandle).toBe('4294967295');
    expect(ok('window_focus', { title: 'a', handle: '1' }).normalized).toEqual({ title: 'a', handle: '1' }); expect(ok('keyboard_press', { keys: ['control', 's'] }).normalized).toEqual({ keys: ['control', 's'] });
    expect(ok('app_launch', { target: 'x'.repeat(260), args: Array(8).fill('y'.repeat(260)) }).normalized.target).toHaveLength(260);
    expect(ok('browser_open', { url: 'x'.repeat(2048) }, { runId: 'r' }).normalized.url).toHaveLength(2048);
    expect(ok('browser_click', { text: 'x'.repeat(500) }, { runId: 'r' }).normalized.text).toHaveLength(500);
    expect(ok('screen_snapshot', { scope: 'region', region: { x: 0, y: 0, width: 1, height: 1 } }).normalized.scope).toBe('region');
  });
  it('文本在规范化点 NFC（不 trim/lowercase），长度按 NFC 后校验', () => {
    const nfd = 'e\u0301';
    const nfc = '\u00e9';
    const k = ok('keyboard_type', { text: nfd }); const k2 = ok('keyboard_type', { text: nfc });
    expect(k.normalized.text).toBe(nfc); expect(k.argsHash).toBe(k2.argsHash);
    const b = ok('browser_type', { selector: '#a', value: nfd }, { runId: 'r' }); const b2 = ok('browser_type', { selector: '#a', value: nfc }, { runId: 'r' });
    expect(b.normalized.value).toBe(nfc); expect(b.argsHash).toBe(b2.argsHash);
    expect(ok('keyboard_type', { text: '  ABC  ' }).normalized.text).toBe('  ABC  ');
    expect(ok('keyboard_type', { text: nfd.repeat(4000) }).normalized.text).toHaveLength(4000);
    expect(ok('keyboard_type', { text: 'a'.repeat(4000) }).normalized.text).toHaveLength(4000);
  });
  it('lone surrogate 拒绝；合法代理对保留', () => {
    for (const bad of ['a\uD800', '\uDC00a', '\uD800', '\uDC00', '\uD800a\uDC00']) {
      expectFail('keyboard_type', { text: bad }, 'invalid_args');
      expectFail('browser_type', { selector: '#a', value: bad }, 'invalid_args', { runId: 'r' });
    }
    const pair = '\uD800\uDC00';
    expect(ok('keyboard_type', { text: pair }).normalized.text).toBe(pair);
    expect(ok('browser_type', { selector: '#a', value: `x${pair}` }, { runId: 'r' }).normalized.value).toBe(`x${pair}`);
  });
});
