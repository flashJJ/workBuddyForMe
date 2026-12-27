import { beforeEach, describe, expect, it } from 'vitest';
import type { Assistant } from '@wbfm/shared/types';
import {
  createAssistantRepository,
  createDatabase,
  createSettingsRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import { createWebCipher } from '../../../../secrets/cipher';
import type { ServiceDeps } from '../../../../services/base/deps';
import { ensureSeedData } from '../../../../services/base/seed';
import type { EnabledSkill } from '../../../../skills/skill-service';
import { assemblePromptBlocks } from '../../assembly/prompt';

const enabledSkill = (name: string, allowedTools: string[] = []): EnabledSkill => ({
  name,
  manifest: {
    name,
    description: `${name} 描述`,
    version: '1.0.0',
    permissions: [],
    promptTemplates: [{ name: 'main', order: 0, content: `流程-${name}` }],
    allowedTools,
    examples: [],
  },
});

describe('v7.53 技能装配：全局默认 × 三态 × 项目收紧（shared 同源）', () => {
  let db: DatabaseInstance;
  let deps: ServiceDeps;
  let baseAssistant: Assistant;

  beforeEach(() => {
    db = createDatabase(':memory:');
    deps = { db, cipher: createWebCipher() };
    ensureSeedData(db);
    baseAssistant = createAssistantRepository(db).list()[0]!;
    const skills = [enabledSkill('skill-a', ['todo_write']), enabledSkill('skill-b')];
    deps.skills = {
      getEnabledSkills: () => skills,
      list: () =>
        skills.map((skill) => ({
          id: skill.name,
          name: skill.name,
          enabled: true,
          sourcePath: `/skills/${skill.name}`,
          exists: true,
          error: null,
          manifest: skill.manifest,
        })),
    } as unknown as ServiceDeps['skills'];
  });

  function assemble(assistant: Assistant, projectId?: string | null) {
    return assemblePromptBlocks({
      deps,
      assistant,
      conversations: { listFacts: () => [] } as never,
      emotionState: null,
      recalledMemories: [],
      contextWindow: 8000,
      conversationId: 'c1',
      intent: { kind: 'follow_up', confidence: 0.9 } as never,
      relationshipEnabled: false,
      projectId: projectId ?? null,
    });
  }

  it('inherit（skillNames=[]）跟随全局默认技能集合；未在默认集合的技能不注入', () => {
    createSettingsRepository(db).setJson('app-settings', {
      globalDefaultSkillNames: ['skill-a'],
    });
    const blocks = assemble({ ...baseAssistant, skillNames: [], enabledTools: ['current_time'] });
    expect(blocks.skillBlock).toContain('skill-a');
    expect(blocks.skillBlock).not.toContain('skill-b');
    expect(blocks.effectiveAssistant.enabledTools).toContain('todo_write');
  });

  it('selected 只启用助手勾选的技能（全局默认不并集）', () => {
    createSettingsRepository(db).setJson('app-settings', {
      globalDefaultSkillNames: ['skill-a'],
    });
    const blocks = assemble({
      ...baseAssistant,
      skillNames: ['skill-b'],
      enabledTools: ['current_time'],
    });
    expect(blocks.skillBlock).toContain('skill-b');
    expect(blocks.skillBlock).not.toContain('skill-a');
    expect(blocks.effectiveAssistant.enabledTools).not.toContain('todo_write');
  });

  it('项目收紧只缩小技能：被项目排除的默认技能不注入提示词与工具', () => {
    createSettingsRepository(db).setJson('app-settings', {
      globalDefaultSkillNames: ['skill-a', 'skill-b'],
      projectCapabilityScopes: { 'p-1': { allowedSkills: ['skill-b'] } },
    });
    const blocks = assemble({ ...baseAssistant, skillNames: [], enabledTools: ['current_time'] }, 'p-1');
    expect(blocks.skillBlock).toContain('skill-b');
    expect(blocks.skillBlock).not.toContain('skill-a');
    expect(blocks.effectiveAssistant.enabledTools).not.toContain('todo_write');
  });

  it('全局默认技能停用即回收（只认全局已启用技能）', () => {
    createSettingsRepository(db).setJson('app-settings', {
      globalDefaultSkillNames: ['skill-a', 'ghost-skill'],
    });
    const blocks = assemble({ ...baseAssistant, skillNames: [], enabledTools: ['current_time'] });
    expect(blocks.skillBlock).toContain('skill-a');
    expect(blocks.skillBlock).not.toContain('ghost-skill');
  });
});
