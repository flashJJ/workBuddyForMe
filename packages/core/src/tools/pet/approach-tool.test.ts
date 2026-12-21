import { describe, expect, it, vi } from 'vitest';
import type { SpatialTarget } from '@wbfm/shared/schemas';
import type { ToolContext } from '../types';
import { createPetApproachTool } from './approach-tool';

const TARGET: SpatialTarget = {
  targetId: 'target-1', observationGeneration: 4,
  providerIdentity: { provider: 'uia' as const, windowHandle: '0xA', processId: 42, uiaPath: 'window/button' },
  kind: 'button' as const, verificationState: 'verified' as const, actionable: false, confidence: 0.9,
  targetRect: {
    space: 'dipGlobal' as const, x: 600, y: 300, width: 120, height: 80,
    displayId: '1', scaleFactor: 1, geometryVersion: 2, observedAt: 1_000,
  },
  approachAnchor: null, observedAt: 1_000, expiresAt: 5_000,
};

function makeContext() {
  const approach = vi.fn(async () => ({ ok: true, open: true, modelId: 'vrm:builtin:rankaluli' }));
  const ctx: ToolContext = {
    knowledgeBaseIds: [],
    retrieve: async () => [],
    pet: {
      capabilities: async () => { throw new Error('unused'); },
      perform: async () => { throw new Error('unused'); },
      approach,
      budget: { calls: 0, sequences: 0 },
    },
  };
  return { ctx, approach };
}

describe('pet_approach 对话内工具', () => {
  it('用受信任 targetRef 解析完整目标并下发给 pet 桥（不占表演配额）', async () => {
    const tool = createPetApproachTool(() => ({
      redeem: (ref: string) => ref === 'ref-main'
        ? { ok: true as const, target: TARGET }
        : { ok: false as const, reason: 'ref-invalid' as const },
    }));
    const { ctx, approach } = makeContext();
    const result = await tool.run({ action: 'set', targetRef: 'ref-main', roamingAllowed: true }, ctx);
    expect(result.ok).toBe(true);
    expect(approach).toHaveBeenCalledWith(
      { action: 'set', target: TARGET, roamingAllowed: true },
      undefined,
    );
    expect(ctx.pet!.budget.calls).toBe(0);
  });

  it('引用被消费/无效时 fail-closed，不调用桌宠通道', async () => {
    const tool = createPetApproachTool(() => ({
      redeem: () => ({ ok: false as const, reason: 'ref-consumed' as const }),
    }));
    const { ctx, approach } = makeContext();
    const result = await tool.run({ action: 'set', targetRef: 'ref-old' }, ctx);
    expect(result.ok).toBe(false);
    expect(JSON.parse(result.output)).toMatchObject({ status: 'rejected', reason: 'approach-target-ref-consumed' });
    expect(approach).not.toHaveBeenCalled();
  });

  it('clear 幂等取消，无需目标引用', async () => {
    const tool = createPetApproachTool(() => null);
    const { ctx, approach } = makeContext();
    const result = await tool.run({ action: 'clear' }, ctx);
    expect(result.ok).toBe(true);
    expect(approach).toHaveBeenCalledWith({ action: 'clear' }, undefined);
  });

  it('桌宠通道未接线时明确不可用', async () => {
    const tool = createPetApproachTool(() => null);
    const ctx: ToolContext = { knowledgeBaseIds: [], retrieve: async () => [] };
    const result = await tool.run({ action: 'clear' }, ctx);
    expect(result.ok).toBe(false);
    expect(result.summary).toContain('不可用');
  });
});
