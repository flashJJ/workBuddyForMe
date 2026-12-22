import { describe, expect, it } from 'vitest';
import { TRUSTED_ARG_FIELDS, type DesktopTrustedContext } from '../desktop-action';
import {
  BROWSER_TOOLS, MINIMAL_VALID, ctxFor, expectFail, failResult, ok, sha256,
} from './desktop-action-fixtures';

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
