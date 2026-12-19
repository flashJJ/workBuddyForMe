import { describe, expect, it, vi } from 'vitest';
import {
  PET_MCP_TOOL_NAMES,
  buildPetCapabilityManifest,
  type PetCommandRequest,
  type PetCommandResponse,
  type PetPerformanceReceipt,
  type PetStatusResponse,
} from '@wbfm/shared/schemas';
import { ChannelUnavailableError } from '../../computer/channel-client';
import { McpInvalidParamsError } from './mcp-server-core';
import { PET_MCP_TOOLS } from './pet-tools';
import { createPetMcpContext } from './pet-context';
import type { PetChannelClient } from '../../pet/channel-client';

const STATUS: PetStatusResponse = {
  open: true,
  modelId: 'haru',
  presenceEnabled: false,
  presencePaused: false,
};

const RECEIPT: PetPerformanceReceipt = {
  requestId: 'mcp-1',
  status: 'completed',
  ok: true,
  startedAt: 1_000,
  finishedAt: 1_500,
};

const MANIFEST = buildPetCapabilityManifest({
  motions: [{ id: 'motion.wave', durationMs: 2_000 }],
  poses: ['pose.bow'],
  props: [],
  scenes: [],
  stage: {
    camera: ['wide'],
    lighting: ['warm'],
    slots: ['center'],
    defaultMoveDurationMs: 1_200,
  },
});

function fakeClient(overrides: Partial<PetChannelClient> = {}): PetChannelClient {
  const command = vi.fn(async (request: PetCommandRequest): Promise<PetCommandResponse> => {
    if (request.action === 'perform') {
      return { ok: true, open: true, modelId: 'haru', receipt: RECEIPT };
    }
    return { ok: true, open: request.action !== 'close', modelId: 'haru' };
  });
  return {
    getInfo: () => ({ version: 1, url: 'http://127.0.0.1:1', token: 't', pid: 1, startedAt: '' }),
    getToken: () => 'token',
    status: async () => STATUS,
    command,
    ...overrides,
  };
}

function textOf(result: { content: Array<{ text: string }> }): unknown {
  return JSON.parse(result.content[0]!.text);
}

describe('Pet MCP 工具（v5.7 旧 7 + v6.3 新 5 + v7.7 attention + v7.9 approach）', () => {
  it('tools/list 固定 14 个且旧工具顺序不变', async () => {
    const ctx = createPetMcpContext({ client: fakeClient() });
    const tools = await ctx.listTools();
    expect(tools.map((t) => t.name)).toEqual([...PET_MCP_TOOL_NAMES]);
    expect(PET_MCP_TOOLS).toHaveLength(14);
    expect(tools.slice(0, 7).map((t) => t.name)).toEqual([
      'pet_status',
      'pet_open',
      'pet_close',
      'pet_say',
      'pet_play_action',
      'pet_set_comfort',
      'pet_switch_model',
    ]);
  });

  it('参数映射到 /pet/command 白名单动作', async () => {
    const client = fakeClient();
    const ctx = createPetMcpContext({ client });
    const say = await ctx.callTool('pet_say', { text: '你好', durationMs: 3000 });
    expect(textOf(say!)).toMatchObject({ ok: true });
    expect(client.command).toHaveBeenCalledWith({ action: 'say', text: '你好', durationMs: 3000 });

    await ctx.callTool('pet_set_comfort', { scale: 1.2, quiet: true });
    expect(client.command).toHaveBeenCalledWith({ action: 'comfort', scale: 1.2, quiet: true });

    await ctx.callTool('pet_attention', { action: 'set', yaw: 0.6, ttlMs: 5000 });
    expect(client.command).toHaveBeenCalledWith({
      action: 'attention',
      target: { action: 'set', yaw: 0.6, ttlMs: 5000 },
    });
    await ctx.callTool('pet_attention', { action: 'clear' });
    expect(client.command).toHaveBeenLastCalledWith({
      action: 'attention', target: { action: 'clear' },
    });
  });

  it('v7.9 D1-A：pet_approach 仅接受受信任 targetRef，解析后透传，clear 幂等', async () => {
    const client = fakeClient();
    const target = {
      targetId: 'target-1', observationGeneration: 4,
      providerIdentity: { provider: 'uia' as const, windowHandle: '0xA', processId: 42, uiaPath: 'window/button' },
      kind: 'button' as const, verificationState: 'verified' as const, actionable: true, confidence: 0.9,
      targetRect: { space: 'dipGlobal' as const, x: 600, y: 300, width: 120, height: 80,
        displayId: '1', scaleFactor: 1, geometryVersion: 2, observedAt: 1_000 },
      approachAnchor: null, observedAt: 1_000, expiresAt: 5_000,
    };
    const resolver = { redeem: (ref: string) => ref === 'ref-1' ? { ok: true as const, target } : { ok: false as const, reason: 'ref-invalid' as const } };
    const ctx = createPetMcpContext({ client, approachTargetRefs: resolver });
    await ctx.callTool('pet_approach', { action: 'set', targetRef: 'ref-1', roamingAllowed: true });
    expect(client.command).toHaveBeenLastCalledWith({ action: 'approach', target: { action: 'set', target, roamingAllowed: true } });
    await ctx.callTool('pet_approach', { action: 'set', targetRef: 'ref-1' });
    expect(client.command).toHaveBeenLastCalledWith({ action: 'approach', target: { action: 'set', target } });
    await ctx.callTool('pet_approach', { action: 'clear' });
    expect(client.command).toHaveBeenLastCalledWith({ action: 'approach', target: { action: 'clear' } });
  });

  it('非法参数抛 McpInvalidParamsError；presence 字段被拒绝', async () => {
    const ctx = createPetMcpContext({ client: fakeClient() });
    await expect(ctx.callTool('pet_say', { text: '' })).rejects.toBeInstanceOf(McpInvalidParamsError);
    await expect(
      ctx.callTool('pet_set_comfort', { quiet: true, presenceEnabled: true }),
    ).rejects.toBeInstanceOf(McpInvalidParamsError);
    await expect(ctx.callTool('pet_switch_model', {})).rejects.toBeInstanceOf(
      McpInvalidParamsError,
    );
    await expect(ctx.callTool('pet_act', { kind: 'motion' })).rejects.toBeInstanceOf(
      McpInvalidParamsError,
    );
    await expect(ctx.callTool('pet_stage', { action: 'camera' })).rejects.toBeInstanceOf(
      McpInvalidParamsError,
    );
    await expect(ctx.callTool('pet_attention', { action: 'set' })).rejects.toBeInstanceOf(
      McpInvalidParamsError,
    );
    await expect(ctx.callTool('pet_attention', { action: 'set', yaw: 7 })).rejects.toBeInstanceOf(
      McpInvalidParamsError,
    );
    await expect(ctx.callTool('pet_attention', { action: 'clear', yaw: 0.2 })).rejects.toBeInstanceOf(McpInvalidParamsError);
    await expect(ctx.callTool('pet_approach', { action: 'set' })).rejects.toBeInstanceOf(McpInvalidParamsError);
    await expect(ctx.callTool('pet_approach', { action: 'set', target: { targetId: 'x' } }))
      .rejects.toBeInstanceOf(McpInvalidParamsError);
    await expect(ctx.callTool('pet_approach', { action: 'clear', roamingAllowed: true }))
      .rejects.toBeInstanceOf(McpInvalidParamsError);
  });

  it('未知工具返回 null；通道不可用转 isError 文本', async () => {
    const ctx = createPetMcpContext({ client: fakeClient() });
    expect(await ctx.callTool('pet_unknown', {})).toBeNull();

    const failing = createPetMcpContext({
      client: fakeClient({
        status: async () => {
          throw new ChannelUnavailableError('通道未就绪');
        },
      }),
    });
    const result = await failing.callTool('pet_status', {});
    expect(result?.isError).toBe(true);
    expect(result?.content[0]?.text).toContain('通道未就绪');
  });

  it('v6.3：pet_capabilities 返回清单；未注入时明确不可用', async () => {
    const ctx = createPetMcpContext({
      client: fakeClient(),
      capabilities: () => MANIFEST,
    });
    const result = await ctx.callTool('pet_capabilities', { kind: 'motions' });
    expect(textOf(result!)).toMatchObject({ digest: MANIFEST.digest, kind: 'motions' });

    const asyncCtx = createPetMcpContext({
      client: fakeClient(),
      capabilities: async () => MANIFEST,
    });
    const asyncResult = await asyncCtx.callTool('pet_capabilities', { kind: 'motions' });
    expect(textOf(asyncResult!)).toMatchObject({ digest: MANIFEST.digest });

    const missing = createPetMcpContext({ client: fakeClient() });
    const unavailable = await missing.callTool('pet_capabilities', {});
    expect(unavailable?.isError).toBe(true);
  });

  it('v6.3：pet_act/prop/stage/perform 转成指令并透出回执', async () => {
    const client = fakeClient();
    const ctx = createPetMcpContext({ client, capabilities: () => MANIFEST });

    const act = await ctx.callTool('pet_act', { kind: 'motion', id: 'motion.wave', loop: true });
    expect(act?.isError).toBeUndefined();
    expect(client.command).toHaveBeenLastCalledWith({
      action: 'perform',
      command: { kind: 'motion', id: 'motion.wave', loop: true },
    });

    await ctx.callTool('pet_prop', { prop: 'teacup', action: 'place' });
    expect(client.command).toHaveBeenLastCalledWith({
      action: 'perform',
      command: { kind: 'prop', prop: 'teacup', action: 'place' },
    });

    await ctx.callTool('pet_stage', { action: 'lighting', preset: 'warm' });
    expect(client.command).toHaveBeenLastCalledWith({
      action: 'perform',
      command: { kind: 'lighting', preset: 'warm' },
    });

    await ctx.callTool('pet_perform', {
      items: [{ atMs: 0, directive: { kind: 'say', text: '开演' } }],
      totalMs: 2_000,
    });
    expect(client.command).toHaveBeenLastCalledWith({
      action: 'perform',
      command: {
        kind: 'sequence',
        items: [{ atMs: 0, directive: { kind: 'say', text: '开演' } }],
        totalMs: 2_000,
      },
    });
  });

  it('v6.3：回执被拒绝时 MCP 结果 isError', async () => {
    const rejected: PetPerformanceReceipt = {
      ...RECEIPT,
      status: 'rejected',
      ok: false,
      reason: 'unknown_capability',
    };
    const client = fakeClient({
      command: vi.fn(async () => ({
        ok: true as const,
        open: true,
        modelId: 'haru',
        receipt: rejected,
      })),
    });
    const ctx = createPetMcpContext({ client });
    const result = await ctx.callTool('pet_act', { kind: 'pose', id: 'pose.none' });
    expect(result?.isError).toBe(true);
    expect(textOf(result!)).toMatchObject({ reason: 'unknown_capability' });
  });

  it('v6.3 M3b：programId 复用节目；缺失时给候选', async () => {
    const program = {
      id: 'pp_tea',
      name: '端茶',
      items: [{ atMs: 0, directive: { kind: 'say' as const, text: '来了' } }],
      totalMs: 2_000,
      createdAt: 1,
      updatedAt: 2,
    };
    const programs = {
      list: () => [program],
      get: (id: string) => (id === program.id ? program : null),
    };
    const client = fakeClient();
    const ctx = createPetMcpContext({ client, programs });
    const result = await ctx.callTool('pet_perform', { programId: 'pp_tea' });
    expect(result?.isError).toBeUndefined();
    expect(client.command).toHaveBeenLastCalledWith({
      action: 'perform',
      command: { kind: 'sequence', items: program.items, totalMs: 2_000 },
    });
    expect(textOf(result!)).toMatchObject({ program: { id: 'pp_tea', name: '端茶' } });

    const missing = await ctx.callTool('pet_perform', { programId: 'pp_te' });
    expect(missing?.isError).toBe(true);
    const body = textOf(missing!) as { suggestions: Array<{ candidates: string[] }> };
    expect(body.suggestions[0]?.candidates).toContain('端茶');
  });

  it('v6.3 M3b：未知能力回执补候选', async () => {
    const rejected: PetPerformanceReceipt = {
      ...RECEIPT,
      status: 'rejected',
      ok: false,
      reason: 'unknown_capability',
      missing: [{ kind: 'motion', id: 'motion.wav' }],
    };
    const client = fakeClient({
      command: vi.fn(async () => ({
        ok: true as const,
        open: true,
        modelId: 'haru',
        receipt: rejected,
      })),
    });
    const ctx = createPetMcpContext({ client, capabilities: () => MANIFEST });
    const result = await ctx.callTool('pet_act', { kind: 'motion', id: 'motion.wav' });
    expect(result?.isError).toBe(true);
    const body = textOf(result!) as { suggestions: Array<{ candidates: string[] }> };
    expect(body.suggestions[0]?.candidates[0]).toBe('motion.wave');
  });
});
