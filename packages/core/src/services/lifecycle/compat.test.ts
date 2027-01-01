import { describe, expect, it } from 'vitest';
import * as canonical from './index';
import * as legacy from '../knowledge/lifecycle';

describe('lifecycle 迁移兼容（ARC-01/02）', () => {
  it('旧深路径 services/knowledge/lifecycle 仍 re-export 同一组函数', () => {
    expect(legacy.purgeAssistantReferences).toBe(canonical.purgeAssistantReferences);
    expect(legacy.purgeKnowledgeBaseReferences).toBe(canonical.purgeKnowledgeBaseReferences);
    expect(legacy.purgeMcpServerReferences).toBe(canonical.purgeMcpServerReferences);
    expect(legacy.purgeSkillReferences).toBe(canonical.purgeSkillReferences);
    expect(legacy.repairDanglingBindings).toBe(canonical.repairDanglingBindings);
    expect(legacy.summarizeSelfData).toBe(canonical.summarizeSelfData);
  });
});
