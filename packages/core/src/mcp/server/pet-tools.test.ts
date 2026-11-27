import { describe, expect, it, vi } from 'vitest';
import type { PetCommandRequest, PetCommandResponse, PetStatusResponse } from '@wbfm/shared/schemas';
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

function fakeClient(overrides: Partial<PetChannelClient> = {}): PetChannelClient {
  const command = vi.fn(async (request: PetCommandRequest): Promise<PetCommandResponse> => ({
    ok: true,
    open: request.action !== 'close',
    modelId: 'haru',
  }));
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

describe('Pet MCP 7 工具（v5.7）', () => {
  it('tools/list 固定 7 个且名称稳定', async () => {
    const ctx = createPetMcpContext({ client: fakeClient() });
    const tools = await ctx.listTools();
    expect(tools.map((t) => t.name)).toEqual([
      'pet_status',
      'pet_open',
      'pet_close',
      'pet_say',
      'pet_play_action',
      'pet_set_comfort',
      'pet_switch_model',
    ]);
    expect(PET_MCP_TOOLS).toHaveLength(7);
  });

  it('参数映射到 /pet/command 白名单动作', async () => {
    const client = fakeClient();
    const ctx = createPetMcpContext({ client });
    const say = await ctx.callTool('pet_say', { text: '你好', durationMs: 3000 });
    expect(textOf(say!)).toMatchObject({ ok: true });
    expect(client.command).toHaveBeenCalledWith({ action: 'say', text: '你好', durationMs: 3000 });

    await ctx.callTool('pet_set_comfort', { scale: 1.2, quiet: true });
    expect(client.command).toHaveBeenCalledWith({ action: 'comfort', scale: 1.2, quiet: true });
  });

  it('非法参数抛 McpInvalidParamsError；presence 字段被拒绝', async () => {
    const ctx = createPetMcpContext({ client: fakeClient() });
    await expect(ctx.callTool('pet_say', { text: '' })).rejects.toBeInstanceOf(
      McpInvalidParamsError,
    );
    await expect(
      ctx.callTool('pet_set_comfort', { quiet: true, presenceEnabled: true }),
    ).rejects.toBeInstanceOf(McpInvalidParamsError);
    await expect(ctx.callTool('pet_switch_model', {})).rejects.toBeInstanceOf(
      McpInvalidParamsError,
    );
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
});
