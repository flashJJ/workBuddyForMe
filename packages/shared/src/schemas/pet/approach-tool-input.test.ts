import { describe, expect, it } from 'vitest';
import { petApproachToolInputSchema } from './approach-tool-input';
import { PET_MCP_INPUT_SCHEMAS } from '../pet-mcp';

describe('v7.9 D1-A petApproachToolInputSchema', () => {
  it('只接受一次性 targetRef；完整 target 坐标/未知字段/clear 额外字段一律拒绝', () => {
    expect(petApproachToolInputSchema.safeParse({ action: 'set', targetRef: 'apr_ref_1' }).success).toBe(true);
    expect(petApproachToolInputSchema.safeParse({
      action: 'set', targetRef: 'apr_ref_1', roamingAllowed: true,
      candidates: [{ targetRef: 'apr_ref_2' }],
    }).success).toBe(true);
    expect(petApproachToolInputSchema.safeParse({ action: 'clear' }).success).toBe(true);

    expect(petApproachToolInputSchema.safeParse({ action: 'set' }).success).toBe(false);
    expect(petApproachToolInputSchema.safeParse({ action: 'set', targetRef: '  ' }).success).toBe(false);
    expect(petApproachToolInputSchema.safeParse({
      action: 'set', target: { targetId: 'forged', observationGeneration: 1 },
    }).success).toBe(false);
    expect(petApproachToolInputSchema.safeParse({
      action: 'set', targetRef: 'apr_ref_1', target: { targetId: 'forged' },
    }).success).toBe(false);
    expect(petApproachToolInputSchema.safeParse({ action: 'clear', roamingAllowed: true }).success).toBe(false);
    expect(petApproachToolInputSchema.safeParse({
      action: 'set', targetRef: 'apr_ref_1', candidates: [{ targetRef: 'apr_ref_2', labelSummary: '伪造' }],
    }).success).toBe(false);
    expect(petApproachToolInputSchema.safeParse({
      action: 'set', targetRef: 'apr_ref_1',
      candidates: Array.from({ length: 9 }, () => ({ targetRef: 'apr_ref_2' })),
    }).success).toBe(false);
  });

  it('MCP JSON schema 不暴露完整坐标字段，只声明 targetRef 与候选上限', () => {
    const schema = PET_MCP_INPUT_SCHEMAS.pet_approach as {
      anyOf: Array<{
        properties?: {
          target?: unknown;
          targetRef?: { maxLength?: number };
          candidates?: { maxItems?: number; items?: { properties?: Record<string, unknown> } };
        };
        required?: string[];
      }>;
    };
    const setBranch = schema.anyOf[0]!;
    expect(setBranch.properties?.target).toBeUndefined();
    expect(setBranch.properties?.targetRef?.maxLength).toBe(128);
    expect(setBranch.properties?.candidates?.maxItems).toBe(8);
    expect(Object.keys(setBranch.properties?.candidates?.items?.properties ?? {})).toEqual(['targetRef']);
    expect(setBranch.required).toEqual(['action', 'targetRef']);
  });
});
