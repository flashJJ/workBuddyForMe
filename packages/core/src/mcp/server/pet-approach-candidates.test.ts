import { describe, expect, it, vi } from 'vitest';
import {
  PET_MCP_INPUT_SCHEMAS,
  type PetCommandRequest,
  type PetCommandResponse,
  type PetStatusResponse,
} from '@wbfm/shared/schemas';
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

const target = {
  targetId: 'target-1', observationGeneration: 4,
  providerIdentity: { provider: 'uia' as const, windowHandle: '0xA', processId: 42, uiaPath: 'window/button' },
  kind: 'button' as const, verificationState: 'verified' as const, actionable: true, confidence: 0.9,
  targetRect: {
    space: 'dipGlobal' as const, x: 600, y: 300, width: 120, height: 80,
    displayId: '1', scaleFactor: 1, geometryVersion: 2, observedAt: 1_000,
  },
  approachAnchor: null, observedAt: 1_000, expiresAt: 5_000,
};
const candidateTarget = {
  ...target, targetId: 'target-a', verificationState: 'needs_confirmation' as const, actionable: false,
  confidence: 0.4, expiresAt: 4_000,
  providerIdentity: { provider: 'uia' as const, windowHandle: '0xA', processId: 42, uiaPath: 'window/button-a' },
};
const candidate = { candidateId: 'c1', labelSummary: '按钮 A', confidence: 0.4, target: candidateTarget };

describe('v7.9 pet_approach 多义候选 MCP 参数', () => {
  it('合法候选原样透传到 approach 动作；JSON schema 声明 candidates 上限 8', async () => {
    const client = fakeClient();
    const ctx = createPetMcpContext({ client });
    await ctx.callTool('pet_approach', { action: 'set', target, candidates: [candidate] });
    expect(client.command).toHaveBeenLastCalledWith({
      action: 'approach', target: { action: 'set', target, candidates: [candidate] },
    });
    const schema = PET_MCP_INPUT_SCHEMAS.pet_approach as {
      anyOf: Array<{ properties?: { candidates?: { maxItems?: number } } }>;
    };
    expect(schema.anyOf[0]?.properties?.candidates?.maxItems).toBe(8);
  });

  it('候选超限、伪造可信字段与额外字段被拒绝', async () => {
    const ctx = createPetMcpContext({ client: fakeClient() });
    await expect(ctx.callTool('pet_approach', {
      action: 'set', target, candidates: Array.from({ length: 9 }, (_, i) => ({
        ...candidate, candidateId: `c${i}`, target: { ...candidateTarget, targetId: `target-${i}` },
      })),
    })).rejects.toBeInstanceOf(McpInvalidParamsError);
    await expect(ctx.callTool('pet_approach', {
      action: 'set', target,
      candidates: [{ ...candidate, target: { ...candidateTarget, verificationState: 'verified', actionable: true } }],
    })).rejects.toBeInstanceOf(McpInvalidParamsError);
    await expect(ctx.callTool('pet_approach', {
      action: 'set', target, candidates: [{ ...candidate, target: { ...candidateTarget, verificationState: 'verified' } }],
    })).rejects.toBeInstanceOf(McpInvalidParamsError);
    await expect(ctx.callTool('pet_approach', {
      action: 'set', target, candidates: [{ ...candidate, extra: true }],
    })).rejects.toBeInstanceOf(McpInvalidParamsError);
  });
});
