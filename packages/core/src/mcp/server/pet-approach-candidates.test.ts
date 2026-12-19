import { describe, expect, it, vi } from 'vitest';
import {
  PET_MCP_INPUT_SCHEMAS,
  SpatialTargetRegistry,
  type PetCommandRequest,
  type PetCommandResponse,
  type PetStatusResponse,
  type SpatialTarget,
} from '@wbfm/shared/schemas';
import { ApproachTargetRefStore } from '../../pet/approach-target-refs';
import { McpInvalidParamsError } from './mcp-server-core';
import { createPetMcpContext } from './pet-context';
import type { PetChannelClient } from '../../pet/channel-client';

const STATUS: PetStatusResponse = {
  open: true, modelId: 'haru', presenceEnabled: false, presencePaused: false,
};

function fakeClient(): PetChannelClient & { command: ReturnType<typeof vi.fn> } {
  const command = vi.fn(async (request: PetCommandRequest): Promise<PetCommandResponse> => ({
    ok: true, open: request.action !== 'close', modelId: 'haru',
  }));
  return {
    getInfo: () => ({ version: 1, url: 'http://127.0.0.1:1', token: 't', pid: 1, startedAt: '' }),
    getToken: () => 'token',
    status: async () => STATUS,
    command,
  };
}

function textOf(result: { content: Array<{ text: string }> }): Record<string, unknown> {
  return JSON.parse(result.content[0]!.text) as Record<string, unknown>;
}

const target: SpatialTarget = {
  targetId: 'target-1', observationGeneration: 4,
  providerIdentity: { provider: 'uia' as const, windowHandle: '0xA', processId: 42, uiaPath: 'window/button' },
  kind: 'button' as const, verificationState: 'verified' as const, actionable: false, confidence: 0.9,
  targetRect: {
    space: 'dipGlobal' as const, x: 600, y: 300, width: 120, height: 80,
    displayId: '1', scaleFactor: 1, geometryVersion: 2, observedAt: 1_000,
  },
  approachAnchor: null, observedAt: 1_000, expiresAt: 5_000,
};
const candidateTarget: SpatialTarget = {
  ...target, targetId: 'target-a', confidence: 0.4, expiresAt: 4_000,
  providerIdentity: { provider: 'uia', windowHandle: '0xA', processId: 42, uiaPath: 'window/button-a' },
};
type RefFailure = 'ref-invalid' | 'ref-consumed' | 'ref-expired' | 'target-stale' | 'target-mismatch';
type RefEntry = { target: SpatialTarget; meta?: { label?: string; role?: string } } | { error: RefFailure };
function resolverFor(entries: Record<string, RefEntry>) {
  return {
    redeem: (ref: string) => {
      const entry = entries[ref];
      if (!entry) return { ok: false as const, reason: 'ref-invalid' as const };
      if ('error' in entry) return { ok: false as const, reason: entry.error };
      return { ok: true as const, ...entry };
    },
  };
}

describe('v7.9 D1-A pet_approach 引用守卫与候选', () => {
  it('候选必须来自受信任引用：解析后降级为 needs_confirmation 并透传；JSON schema 上限 8', async () => {
    const client = fakeClient();
    const ctx = createPetMcpContext({
      client,
      approachTargetRefs: resolverFor({
        'ref-main': { target },
        'ref-a': { target: { ...candidateTarget, verificationState: 'verified' }, meta: { label: '按钮 A' } },
      }),
    });
    await ctx.callTool('pet_approach', {
      action: 'set', targetRef: 'ref-main', candidates: [{ targetRef: 'ref-a' }],
    });
    expect(client.command).toHaveBeenLastCalledWith({
      action: 'approach',
      target: {
        action: 'set',
        target,
        candidates: [{
          candidateId: 'ref-1', labelSummary: '按钮 A', confidence: 0.4,
          target: { ...candidateTarget, verificationState: 'needs_confirmation', actionable: false, approachAnchor: null },
        }],
      },
    });
    const schema = PET_MCP_INPUT_SCHEMAS.pet_approach as {
      anyOf: Array<{ properties?: { candidates?: { maxItems?: number } } }>;
    };
    expect(schema.anyOf[0]?.properties?.candidates?.maxItems).toBe(8);
  });

  it('无安全通道/伪造完整目标/候选超限或额外字段一律拒绝', async () => {
    const client = fakeClient();
    const noResolver = createPetMcpContext({ client });
    const missing = await noResolver.callTool('pet_approach', { action: 'set', targetRef: 'ref-main' });
    expect(missing?.isError).toBe(true);
    expect(textOf(missing!)).toMatchObject({ ok: false, reason: 'approach-target-refs-unavailable' });
    expect(client.command).not.toHaveBeenCalled();

    const ctx = createPetMcpContext({ client, approachTargetRefs: resolverFor({ 'ref-main': { target } }) });
    await expect(ctx.callTool('pet_approach', { action: 'set', target }))
      .rejects.toBeInstanceOf(McpInvalidParamsError);
    await expect(ctx.callTool('pet_approach', {
      action: 'set', targetRef: 'ref-main',
      candidates: Array.from({ length: 9 }, (_, i) => ({ targetRef: `ref-${i}` })),
    })).rejects.toBeInstanceOf(McpInvalidParamsError);
    await expect(ctx.callTool('pet_approach', {
      action: 'set', targetRef: 'ref-main', candidates: [{ targetRef: 'ref-a', labelSummary: '伪造' }],
    })).rejects.toBeInstanceOf(McpInvalidParamsError);
  });

  it('过期/已用/失效引用与候选身份/代际/TTL/矩形不匹配均 fail-closed 且不下发命令', async () => {
    const client = fakeClient();
    const cases: Array<{ entries: Record<string, RefEntry>; input: Record<string, unknown>; reason: string }> = [
      { entries: { 'ref-main': { error: 'ref-expired' } }, input: { action: 'set', targetRef: 'ref-main' }, reason: 'approach-target-ref-expired' },
      { entries: { 'ref-main': { error: 'ref-consumed' } }, input: { action: 'set', targetRef: 'ref-main' }, reason: 'approach-target-ref-consumed' },
      { entries: { 'ref-main': { error: 'target-stale' } }, input: { action: 'set', targetRef: 'ref-main' }, reason: 'approach-target-stale' },
      {
        entries: { 'ref-main': { target }, 'ref-bad': { error: 'ref-invalid' } },
        input: { action: 'set', targetRef: 'ref-main', candidates: [{ targetRef: 'ref-bad' }] },
        reason: 'approach-candidate-ref-invalid',
      },
      {
        entries: { 'ref-main': { target }, 'ref-b': { target: { ...candidateTarget, observationGeneration: 5 } } },
        input: { action: 'set', targetRef: 'ref-main', candidates: [{ targetRef: 'ref-b' }] },
        reason: 'approach-candidate-generation-mismatch',
      },
      {
        entries: {
          'ref-main': { target },
          'ref-c': { target: { ...candidateTarget, providerIdentity: { provider: 'uia', windowHandle: '0xB', processId: 42, uiaPath: 'window/button-a' } } },
        },
        input: { action: 'set', targetRef: 'ref-main', candidates: [{ targetRef: 'ref-c' }] },
        reason: 'approach-candidate-window-mismatch',
      },
      {
        entries: { 'ref-main': { target }, 'ref-d': { target: { ...candidateTarget, expiresAt: 6_000 } } },
        input: { action: 'set', targetRef: 'ref-main', candidates: [{ targetRef: 'ref-d' }] },
        reason: 'approach-candidate-ttl',
      },
      {
        entries: { 'ref-main': { target }, 'ref-e': { target: { ...candidateTarget, targetRect: null } } },
        input: { action: 'set', targetRef: 'ref-main', candidates: [{ targetRef: 'ref-e' }] },
        reason: 'approach-candidate-missing-rect',
      },
      {
        entries: { 'ref-main': { target }, 'ref-a': { target: candidateTarget } },
        input: { action: 'set', targetRef: 'ref-main', candidates: [{ targetRef: 'ref-a' }, { targetRef: 'ref-a' }] },
        reason: 'approach-candidate-duplicate',
      },
    ];
    for (const item of cases) {
      const ctx = createPetMcpContext({ client, approachTargetRefs: resolverFor(item.entries) });
      const result = await ctx.callTool('pet_approach', item.input);
      expect(result?.isError).toBe(true);
      expect(textOf(result!)).toMatchObject({ ok: false, reason: item.reason });
    }
    expect(client.command).not.toHaveBeenCalled();
  });

  it('真实一次性引用：首次解析成功，二次复用被拒绝且命令只下发一次', async () => {
    const client = fakeClient();
    const registry = new SpatialTargetRegistry();
    expect(registry.upsert(target, 1_000).ok).toBe(true);
    let seq = 0;
    const refs = new ApproachTargetRefStore({
      registry, now: () => 1_000, issueToken: () => `ref-real-${++seq}`,
    });
    const issued = refs.issue(target);
    expect(issued?.ref).toBe('ref-real-1');
    const ctx = createPetMcpContext({ client, approachTargetRefs: refs });
    const ok = await ctx.callTool('pet_approach', { action: 'set', targetRef: issued!.ref });
    expect(ok?.isError).toBeUndefined();
    expect(client.command).toHaveBeenCalledTimes(1);
    const replay = await ctx.callTool('pet_approach', { action: 'set', targetRef: issued!.ref });
    expect(replay?.isError).toBe(true);
    expect(textOf(replay!)).toMatchObject({ reason: 'approach-target-ref-consumed' });
    expect(client.command).toHaveBeenCalledTimes(1);
  });
});
