import { describe, expect, it } from 'vitest';
import { DESKTOP_WRITE_TOOLS } from '../../governance/policy';
import {
  LEGACY_TASK_GRANT_ALLOWLIST,
  createTaskGrantRegistry,
  isLegacyTaskGrantAllowed,
  type ActionGrantInput,
} from './task-grants';

const NOW = 1_000_000;
const makeRegistry = (now = NOW) => createTaskGrantRegistry({ now: () => now });

function baseGrant(overrides: Partial<ActionGrantInput> = {}): ActionGrantInput {
  return {
    grantId: 'grant-1',
    scope: 'scope-1',
    server: 'builtin',
    toolName: 'mouse_click',
    actionId: 'mouse_click',
    mode: 'default',
    risk: 'high',
    targetId: 'target-1',
    targetGeneration: 2,
    argsHash: 'a'.repeat(64),
    policyVersion: 'v7.10-policy-1',
    policyHash: 'b'.repeat(64),
    policyFingerprint: 'c'.repeat(64),
    runGeneration: 1,
    stopEpoch: 3,
    issuedAt: NOW,
    expiresAt: NOW + 60_000,
    ...overrides,
  };
}

function baseQuery(overrides: Partial<Parameters<ReturnType<typeof createTaskGrantRegistry>['matchActionGrant']>[0]> = {}) {
  return {
    scope: 'scope-1',
    toolName: 'mouse_click',
    actionId: 'mouse_click',
    mode: 'default',
    targetId: 'target-1',
    targetGeneration: 2,
    argsHash: 'a'.repeat(64),
    runGeneration: 1,
    stopEpoch: 3,
    now: NOW + 1_000,
    ...overrides,
  };
}

describe('任务级批量授权（remember=task）', () => {
  it('授权后同作用域免确认，跨作用域不共享', () => {
    const reg = createTaskGrantRegistry();
    reg.grant('mouse_click', 'conv-1');
    expect(reg.isGranted('mouse_click', 'conv-1')).toBe(true);
    expect(reg.isGranted('mouse_click', 'conv-2')).toBe(false);
    expect(reg.isGranted('keyboard_type', 'conv-1')).toBe(false);
  });

  it('clear(scope) 只清该作用域；clear() 清空全部', () => {
    const reg = createTaskGrantRegistry();
    reg.grant('a', 's1');
    reg.grant('b', 's2');
    reg.clear('s1');
    expect(reg.isGranted('a', 's1')).toBe(false);
    expect(reg.isGranted('b', 's2')).toBe(true);
    reg.clear();
    expect(reg.isGranted('b', 's2')).toBe(false);
  });
});

describe('v7.10 Task 2：ActionBinding 精确授权记录（TR-2.1/TR-2.3）', () => {
  it('grantAction 保存完整绑定字段，精确匹配才返回记录', () => {
    const reg = makeRegistry();
    const record = reg.grantAction(baseGrant({ paths: ['/ws/a.txt'], origin: 'https://a.test' }));
    expect(record).toMatchObject({
      grantId: 'grant-1', scope: 'scope-1', server: 'builtin', toolName: 'mouse_click',
      actionId: 'mouse_click', mode: 'default', targetId: 'target-1', targetGeneration: 2,
      paths: ['/ws/a.txt'], origin: 'https://a.test', argsHash: 'a'.repeat(64),
      runGeneration: 1, stopEpoch: 3, issuedAt: NOW, expiresAt: NOW + 60_000,
    });
    const query = baseQuery({ paths: ['/ws/a.txt'], origin: 'https://a.test' });
    expect(reg.matchActionGrant(query)?.grantId).toBe('grant-1');
    expect(Object.isFrozen(reg.listActionGrants('scope-1')[0])).toBe(true);
  });

  it('目标/代际/mode/路径/Origin/argsHash/作用域/过期任一变化均不匹配', () => {
    const reg = makeRegistry();
    reg.grantAction(baseGrant({ paths: ['/ws/a.txt'], origin: 'https://a.test' }));
    const query = { paths: ['/ws/a.txt'], origin: 'https://a.test' };
    const mismatches = [
      { scope: 'scope-2' },
      { targetId: 'target-2' },
      { targetGeneration: 3 },
      { mode: 'full_access' },
      { actionId: 'window_focus' },
      { toolName: 'window_focus' },
      { argsHash: 'd'.repeat(64) },
      { paths: ['/ws/b.txt'] },
      { paths: undefined },
      { origin: 'https://b.test' },
      { origin: undefined },
      { runGeneration: 2 },
      { stopEpoch: 4 },
      { now: NOW + 60_000 },
    ];
    for (const patch of mismatches) {
      expect(reg.matchActionGrant({ ...baseQuery(query), ...patch }), JSON.stringify(patch)).toBeNull();
    }
    // 未传 paths/origin 的授权只匹配未传 paths/origin 的查询
    reg.grantAction(baseGrant({ grantId: 'grant-plain', targetId: 'target-plain' }));
    expect(reg.matchActionGrant(baseQuery({ targetId: 'target-plain' }))?.grantId).toBe('grant-plain');
    expect(reg.matchActionGrant(baseQuery({ targetId: 'target-plain', origin: 'https://x.test' }))).toBeNull();
  });

  it('相同绑定多次授权取最新记录；list/revoke/clear/clearRun 按作用域与代际隔离', () => {
    const reg = makeRegistry(NOW + 1_000);
    reg.grantAction(baseGrant({ grantId: 'old', issuedAt: NOW, expiresAt: NOW + 60_000 }));
    reg.grantAction(baseGrant({ grantId: 'new', issuedAt: NOW + 500, expiresAt: NOW + 60_000 }));
    expect(reg.matchActionGrant(baseQuery())?.grantId).toBe('new');
    expect(reg.listActionGrants('scope-1').map((r) => r.grantId)).toEqual(['old', 'new']);
    expect(reg.revokeActionGrant('new', 'other-scope')).toBe(false);
    expect(reg.revokeActionGrant('new', 'scope-1')).toBe(true);
    expect(reg.matchActionGrant(baseQuery())?.grantId).toBe('old');
    expect(reg.revokeActionGrant('missing')).toBe(false);

    reg.grantAction(baseGrant({ grantId: 'gen-2', runGeneration: 2 }));
    reg.clearRun('scope-1', 1);
    expect(reg.listActionGrants('scope-1').map((r) => r.grantId)).toEqual(['gen-2']);
    reg.clear('scope-1');
    expect(reg.listActionGrants('scope-1')).toEqual([]);
  });

  it('过期记录不匹配且查询时被清理；非法输入抛错', () => {
    const reg = makeRegistry(NOW + 70_000);
    reg.grantAction(baseGrant());
    expect(reg.matchActionGrant(baseQuery({ now: NOW + 70_000 }))).toBeNull();
    expect(reg.listActionGrants('scope-1')).toEqual([]);
    expect(() => reg.grantAction(baseGrant({ expiresAt: NOW }))).toThrow('expiresAt');
    expect(() => reg.grantAction(baseGrant({ scope: '' }))).toThrow('scope');
    expect(() => reg.grantAction(baseGrant({ targetGeneration: 1.5 }))).toThrow('targetGeneration');
    expect(() => reg.grantAction(baseGrant({ paths: [1 as unknown as string] }))).toThrow('paths');
  });
});

describe('v7.10 Task 2：旧 scope→Set<toolName> 低风险白名单（V710-R0-4 / TR-2.4）', () => {
  it('白名单仅含只读低风险单模式工具，排除桌面写/复合/文件写/命令/浏览器写', () => {
    for (const name of DESKTOP_WRITE_TOOLS) {
      expect(isLegacyTaskGrantAllowed(name), name).toBe(false);
    }
    for (const name of [
      'FileSystem', 'App', 'write_file', 'delete_file', 'fetch_webpage', 'PowerShell',
      'Registry', 'Process', 'Click', 'Type', 'window_focus', 'browser_close', '*',
    ]) {
      expect(isLegacyTaskGrantAllowed(name), name).toBe(false);
    }
    for (const name of LEGACY_TASK_GRANT_ALLOWLIST) {
      expect(isLegacyTaskGrantAllowed(name), name).toBe(true);
      expect(DESKTOP_WRITE_TOOLS as readonly string[]).not.toContain(name);
    }
  });

  it('原始 grant/isGranted 兼容仍记录命中，但 isLegacyGrantUsable 仅对白名单生效', () => {
    const reg = createTaskGrantRegistry();
    reg.grant('mouse_click', 'scope-1');
    reg.grant('window_list', 'scope-1');
    expect(reg.isGranted('mouse_click', 'scope-1')).toBe(true);
    expect(reg.isLegacyGrantUsable('mouse_click', 'scope-1')).toBe(false);
    expect(reg.isLegacyGrantUsable('window_list', 'scope-1')).toBe(true);
    expect(reg.isLegacyGrantUsable('window_list', 'scope-2')).toBe(false);
  });
});
