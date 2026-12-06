import { describe, expect, it } from 'vitest';
import { SCRIPT_STAGE_MOTIONS, STAGE_SAFE_BEHAVIORS } from '@wbfm/shared/schemas';
import { createScriptPrimitives } from '../validation/registry';
import { stageSafePrimitives } from './service-helpers';

describe('v6.18 生成目录对齐舞台白名单', () => {
  it('只保留舞台可执行的 motion / behavior', () => {
    const safe = stageSafePrimitives(createScriptPrimitives());
    expect(safe.motions).toContain('motion.point-front');
    expect(safe.motions).not.toContain('motion.stance-sway');
    expect(safe.behaviors).toContain('behavior.bow');
    expect(safe.motions.every((id) => SCRIPT_STAGE_MOTIONS.includes(id))).toBe(true);
    expect(safe.behaviors.every((id) => STAGE_SAFE_BEHAVIORS.includes(id))).toBe(true);
  });
});
