import { describe, expect, it } from 'vitest';
import { createPetMcpContext } from '../pet-context';
import { fakeClient } from './pet-tools-fixtures';

describe('Pet MCP pet_approach 参数解析', () => {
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
});
