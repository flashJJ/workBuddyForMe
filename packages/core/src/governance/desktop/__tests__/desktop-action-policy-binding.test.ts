import { afterAll, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import {
  DEFAULT_AGENT_POLICY,
  canonicalJson,
  resolveAgentPolicy,
  type AgentPolicy,
} from '@wbfm/shared/schemas';
import { evaluateDesktopActionPolicy } from '../desktop-action-policy';
import { createPolicyFixture } from './fixtures';

const fixture = createPolicyFixture();
afterAll(() => fixture.cleanup());
const BASE_POLICY: AgentPolicy = resolveAgentPolicy(DEFAULT_AGENT_POLICY);
const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

function evalAction(
  overrides: Partial<Parameters<typeof evaluateDesktopActionPolicy>[0]> = {},
) {
  return evaluateDesktopActionPolicy({
    server: 'windows-mcp',
    toolName: 'FileSystem',
    permissionMode: 'confirm_each',
    args: { mode: 'read', path: fixture.insideFile },
    workspacePath: fixture.workspace,
    policy: BASE_POLICY,
    ...overrides,
  });
}

describe('v7.10 Task 1 TR-1.3：稳定 binding 与 policyHash（路径/Origin/mode/target/摘要）', () => {
  it('同一规范化输入生成稳定 binding 与 policyHash，键序无关', () => {
    const first = evalAction({
      args: { mode: 'read', path: fixture.insideFile, options: { b: 2, a: 1 } },
    });
    const second = evalAction({
      args: { options: { a: 1, b: 2 }, path: fixture.insideFile, mode: 'read' },
    });
    expect(second.binding).toEqual(first.binding);
    expect(second.policyHash).toBe(first.policyHash);
    expect(first.policyHash).toMatch(/^[a-f0-9]{64}$/);
    expect(first.binding.argsHash).toBe(
      sha256(canonicalJson({ mode: 'read', path: fixture.insideFile, options: { b: 2, a: 1 } })),
    );
    expect(first.binding.policyVersion).toBe('v7.10-policy-1');
    expect(first.binding.policyFingerprint).toMatch(/^[a-f0-9]{64}$/);
    // 相同输入变化的只是目标摘要不一定改变，但重复求值必须稳定
    expect(evalAction().policyHash).toBe(evalAction().policyHash);
  });

  it('路径、mode、target、输入摘要、策略变化都会改变 binding 与 policyHash', () => {
    const base = evalAction({ target: { targetId: 'target-1', generation: 1 } });
    const pathChanged = evalAction({
      args: { mode: 'read', path: fixture.insideFile2 },
      target: { targetId: 'target-1', generation: 1 },
    });
    const modeChanged = evalAction({
      args: { mode: 'info', path: fixture.insideFile },
      target: { targetId: 'target-1', generation: 1 },
    });
    const targetIdChanged = evalAction({ target: { targetId: 'target-2', generation: 1 } });
    const generationChanged = evalAction({ target: { targetId: 'target-1', generation: 2 } });
    const argsChanged = evalAction({
      args: { mode: 'read', path: fixture.insideFile, offset: 10 },
      target: { targetId: 'target-1', generation: 1 },
    });
    const policyChanged = evalAction({
      target: { targetId: 'target-1', generation: 1 },
      policy: resolveAgentPolicy({
        ...DEFAULT_AGENT_POLICY,
        tools: { deny: ['OtherTool'], allow: [], dangerAllow: [] },
      }),
    });
    const all = [base, pathChanged, modeChanged, targetIdChanged, generationChanged, argsChanged, policyChanged];
    for (const result of all) {
      expect(result.policyHash).toMatch(/^[a-f0-9]{64}$/);
      expect(result.binding).toMatchObject({ targetId: expect.any(String), targetGeneration: expect.any(Number) });
    }
    expect(base.binding).toMatchObject({
      actionId: 'FileSystem:read', mode: 'read', path: fixture.insideFile,
      targetId: 'target-1', targetGeneration: 1,
    });
    expect(pathChanged.binding.path).toBe(fixture.insideFile2);
    expect(modeChanged.binding.actionId).toBe('FileSystem:info');
    expect(targetIdChanged.binding.targetId).toBe('target-2');
    expect(generationChanged.binding.targetGeneration).toBe(2);
    expect(argsChanged.binding.argsHash).not.toBe(base.binding.argsHash);
    expect(policyChanged.binding.policyFingerprint).not.toBe(base.binding.policyFingerprint);
    expect(new Set(all.map((item) => item.policyHash)).size).toBe(all.length);
  });

  it('提供的 argsHash 必须与规范化 args 一致，否则 fail-closed；目标字段非法拒绝', () => {
    const args = { mode: 'read', path: fixture.insideFile };
    const matching = evalAction({ args, argsHash: sha256(canonicalJson(args)) });
    expect(matching.decision).toBe('allow');
    expect(evalAction({ args, argsHash: 'f'.repeat(64) })).toMatchObject({
      decision: 'deny', reasonCode: 'ARGS_HASH_MISMATCH',
    });
    expect(evalAction({ args, argsHash: 'not-a-hash' })).toMatchObject({
      decision: 'deny', reasonCode: 'ARGS_HASH_MISMATCH',
    });
    for (const target of [
      { targetId: '', generation: 1 },
      { targetId: 1, generation: 1 },
      { targetId: 't', generation: -1 },
      { targetId: 't', generation: 1.5 },
      { targetId: 't', generation: Number.NaN },
      'target',
    ]) {
      expect(evalAction({ target: target as never }), JSON.stringify(target))
        .toMatchObject({ decision: 'deny', reasonCode: 'INVALID_ARGS' });
    }
  });
});

describe('v7.10 Task 1：Origin/域名策略（browser_*）', () => {
  function evalBrowser(
    toolName: string,
    args: Record<string, unknown>,
    options: { origin?: string; policy?: AgentPolicy; permissionMode?: 'confirm_each' | 'full_access' } = {},
  ) {
    return evaluateDesktopActionPolicy({
      server: 'builtin',
      toolName,
      permissionMode: options.permissionMode ?? 'confirm_each',
      args,
      ...(options.origin ? { origin: options.origin } : {}),
      policy: options.policy ?? BASE_POLICY,
    });
  }
  const domainPolicy = resolveAgentPolicy({
    ...DEFAULT_AGENT_POLICY,
    domains: { allow: ['*.example.com'], deny: ['bad.example.com', '*.evil.com'] },
  });

  it('browser_open 从 url 推导 Origin：deny 优先、allow 非空未命中拒绝、非法协议拒绝', () => {
    expect(evalBrowser('browser_open', { url: 'https://sub.example.com/path?q=1' }, { policy: domainPolicy }))
      .toMatchObject({
        decision: 'ask', binding: { origin: 'https://sub.example.com', actionId: 'browser_open' },
      });
    expect(evalBrowser('browser_open', { url: 'https://bad.example.com' }, { policy: domainPolicy }))
      .toMatchObject({ decision: 'deny', reasonCode: 'DOMAIN_DENIED', layer: 'origin', matchedRule: 'domain:bad.example.com' });
    expect(evalBrowser('browser_open', { url: 'https://x.evil.com' }, { policy: domainPolicy }))
      .toMatchObject({ decision: 'deny', reasonCode: 'DOMAIN_DENIED' });
    expect(evalBrowser('browser_open', { url: 'https://other.org' }, { policy: domainPolicy }))
      .toMatchObject({ decision: 'deny', reasonCode: 'DOMAIN_NOT_ALLOWED', layer: 'origin' });
    for (const url of ['file:///C:/a', 'javascript:alert(1)', 'ftp://example.com', 'not a url', '']) {
      expect(evalBrowser('browser_open', { url }), url)
        .toMatchObject({ decision: 'deny', reasonCode: 'INVALID_ORIGIN', layer: 'origin' });
    }
  });

  it('browser_open 受信任注入的 allowDomains/denyDomains 叠加生效', () => {
    expect(evalBrowser('browser_open', {
      url: 'https://blocked.test', runId: 'r1', allowDomains: [], denyDomains: ['blocked.test'],
    })).toMatchObject({ decision: 'deny', reasonCode: 'DOMAIN_DENIED', matchedRule: 'domain:blocked.test' });
    expect(evalBrowser('browser_open', {
      url: 'https://other.test', runId: 'r1', allowDomains: ['ok.test'], denyDomains: [],
    })).toMatchObject({ decision: 'deny', reasonCode: 'DOMAIN_NOT_ALLOWED' });
    expect(evalBrowser('browser_open', {
      url: 'https://ok.test', runId: 'r1', allowDomains: ['ok.test'], denyDomains: [],
    })).toMatchObject({ decision: 'ask', binding: { origin: 'https://ok.test' } });
    expect(evalBrowser('browser_open', {
      url: 'https://ok.test', runId: 'r1', allowDomains: 'ok.test', denyDomains: [],
    })).toMatchObject({ decision: 'deny', reasonCode: 'INVALID_ARGS' });
  });

  it('非 open 的 browser 工具按提供 origin 校验；无 origin 保持可判定；Origin 变化改变 binding', () => {
    expect(evalBrowser('browser_click', { selector: '#a', runId: 'r1' }, { origin: 'https://bad.example.com', policy: domainPolicy }))
      .toMatchObject({ decision: 'deny', reasonCode: 'DOMAIN_DENIED', layer: 'origin' });
    expect(evalBrowser('browser_click', { selector: '#a', runId: 'r1' }, { origin: 'https://other.org', policy: domainPolicy }))
      .toMatchObject({ decision: 'deny', reasonCode: 'DOMAIN_NOT_ALLOWED' });
    expect(evalBrowser('browser_click', { selector: '#a', runId: 'r1' }, { origin: 'https://ok.example.com', policy: domainPolicy }))
      .toMatchObject({ decision: 'ask', binding: { origin: 'https://ok.example.com' } });
    const noOrigin = evalBrowser('browser_click', { selector: '#a', runId: 'r1' });
    expect(noOrigin.decision).toBe('ask');
    expect(noOrigin.binding.origin).toBeUndefined();
    expect(evalBrowser('browser_click', { selector: '#a', runId: 'r1' }, { origin: 'bad path' }))
      .toMatchObject({ decision: 'deny', reasonCode: 'INVALID_ORIGIN' });
    const a = evalBrowser('browser_open', { url: 'https://a.example.com' }, { policy: domainPolicy });
    const b = evalBrowser('browser_open', { url: 'https://b.example.com' }, { policy: domainPolicy });
    expect(a.binding.origin).not.toBe(b.binding.origin);
    expect(a.policyHash).not.toBe(b.policyHash);
    const full = evalBrowser('browser_open', { url: 'https://a.example.com' }, {
      policy: domainPolicy, permissionMode: 'full_access',
    });
    expect(full).toMatchObject({
      decision: 'allow', requiresExecutionChain: true, skipsHitl: true,
    });
    expect(full.binding).toEqual(a.binding);
    expect(full.policyHash).not.toBe(a.policyHash);
  });
});
