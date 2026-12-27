import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { assistantCreateSchema, settingsUpdateSchema } from '@wbfm/shared/schemas';
import { SCHEMA_LIMITS } from '@wbfm/shared/constants';
import {
  createDatabase,
  createKnowledgeRepository,
  createSettingsRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher, type SecretCipher } from '../../../secrets/cipher';
import { createSettingsService } from '../settings-service';
import {
  resolveAssistantCapabilityScopes,
  resolveGlobalDefaultNames,
  resolveProjectCapabilityScopes,
} from '../settings-resolvers';
import { createAssistantsService } from '../../assistant/assistant-service';

describe('v7.53 能力作用域设置（settings KV，无 schema 迁移）', () => {
  let db: DatabaseInstance;
  let cipher: SecretCipher;
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = mkdtempSync(join(tmpdir(), 'wbfm-capscope-'));
    setDataRootForTest(tempRoot);
    db = createDatabase(':memory:');
    cipher = createWebCipher();
  });

  afterEach(() => {
    db.close();
    resetDataRootForTest();
  });

  it('默认值为空集合/空记录', () => {
    const settings = createSettingsService({ db, cipher }).get();
    expect(settings.globalDefaultSkillNames).toEqual([]);
    expect(settings.globalDefaultToolNames).toEqual([]);
    expect(settings.globalDefaultMcpServerNames).toEqual([]);
    expect(settings.assistantCapabilityScopes).toEqual({});
    expect(settings.projectCapabilityScopes).toEqual({});
  });

  it('写入合并持久化并归一：去空白/去重/丢弃非法三态与空项目规则', () => {
    const service = createSettingsService({ db, cipher });
    const updated = service.update({
      globalDefaultSkillNames: [' weekly-report ', 'weekly-report', 'meeting-notes'],
      globalDefaultToolNames: [' current_time ', 'current_time'],
      globalDefaultMcpServerNames: ['local-mcp'],
      assistantCapabilityScopes: {
        'asst-1': { tools: 'inherit', skills: 'none' },
        'asst-bad': { tools: 'bogus' as never },
      },
      projectCapabilityScopes: {
        'proj-1': { allowedTools: ['current_time', 'current_time', ''], allowedSkills: [] },
        'proj-empty': {},
      },
    });
    expect(updated.globalDefaultSkillNames).toEqual(['weekly-report', 'meeting-notes']);
    expect(updated.globalDefaultToolNames).toEqual(['current_time']);
    expect(updated.globalDefaultMcpServerNames).toEqual(['local-mcp']);
    expect(updated.assistantCapabilityScopes).toEqual({ 'asst-1': { tools: 'inherit', skills: 'none' } });
    expect(updated.projectCapabilityScopes).toEqual({ 'proj-1': { allowedTools: ['current_time'], allowedSkills: [] } });
    // 再次读取仍保持（持久化落库）
    expect(service.get().globalDefaultToolNames).toEqual(['current_time']);
  });

  it('schema 上限与解析器钳制（非法形状丢弃/条数封顶）', () => {
    const skillOverflow = Array.from(
      { length: SCHEMA_LIMITS.GLOBAL_DEFAULT_SKILLS + 1 },
      (_, i) => `skill-${i}`,
    );
    expect(settingsUpdateSchema.safeParse({ globalDefaultSkillNames: skillOverflow }).success).toBe(
      false,
    );
    const toolOverflow = Array.from(
      { length: SCHEMA_LIMITS.GLOBAL_DEFAULT_TOOLS + 1 },
      (_, i) => `tool_${i}`,
    );
    expect(settingsUpdateSchema.safeParse({ globalDefaultToolNames: toolOverflow }).success).toBe(
      false,
    );
    const mcpOverflow = Array.from(
      { length: SCHEMA_LIMITS.GLOBAL_DEFAULT_MCP_SERVERS + 1 },
      (_, i) => `mcp-${i}`,
    );
    expect(
      settingsUpdateSchema.safeParse({ globalDefaultMcpServerNames: mcpOverflow }).success,
    ).toBe(false);
    expect(
      settingsUpdateSchema.safeParse({ assistantCapabilityScopes: { a: { tools: 'bad' } } }).success,
    ).toBe(false);

    expect(resolveGlobalDefaultNames('bad', 10)).toEqual([]);
    expect(resolveGlobalDefaultNames([1, ' a ', 'a', '', 'b'], 2)).toEqual(['a', 'b']);
    expect(resolveGlobalDefaultNames(skillOverflow, SCHEMA_LIMITS.GLOBAL_DEFAULT_SKILLS)).toHaveLength(
      SCHEMA_LIMITS.GLOBAL_DEFAULT_SKILLS,
    );
    expect(resolveAssistantCapabilityScopes(['bad'])).toEqual({});
    expect(resolveAssistantCapabilityScopes({ ' a ': { knowledge: 'none', tools: 'x' } })).toEqual({
      a: { knowledge: 'none' },
    });
    expect(resolveProjectCapabilityScopes({ 'p ': { allowedSkills: [' s1 ', 's1'], allowedTools: 'bad' } })).toEqual({
      p: { allowedSkills: ['s1'] },
    });
  });

  it('读时钳制手改 settings_kv 的脏值（非数组/超限/非法字段）', () => {
    createSettingsRepository(db).setJson('app-settings', {
      globalDefaultToolNames: [' current_time ', 'current_time', { bad: true }],
      globalDefaultSkillNames: 'not-array',
      assistantCapabilityScopes: { a: { skills: 'unknown', tools: 'inherit' } },
      projectCapabilityScopes: { p: { allowedTools: [1, ' current_time '] } },
    });
    const settings = createSettingsService({ db, cipher }).get();
    expect(settings.globalDefaultToolNames).toEqual(['current_time']);
    expect(settings.globalDefaultSkillNames).toEqual([]);
    expect(settings.assistantCapabilityScopes).toEqual({ a: { tools: 'inherit' } });
    expect(settings.projectCapabilityScopes).toEqual({ p: { allowedTools: ['current_time'] } });
  });

  it('助手写入校验：全局默认知识库非空时允许空库助手启用 knowledge_search', () => {
    const kb = createKnowledgeRepository(db).create({
      name: '全局库',
      chunkSize: 500,
      chunkOverlap: 80,
    });
    const assistants = createAssistantsService({ db, cipher });
    // 全局默认知识库为空：保持既有 422 语义
    expect(() =>
      assistants.create(
        assistantCreateSchema.parse({ name: '空库助手', enabledTools: ['knowledge_search'] }),
      ),
    ).toThrow(/关联知识库/);
    createSettingsService({ db, cipher }).update({ globalDefaultKnowledgeBaseIds: [kb.id] });
    const created = assistants.create(
      assistantCreateSchema.parse({ name: '继承全局库', enabledTools: ['knowledge_search'] }),
    );
    expect(created.enabledTools).toEqual(['knowledge_search']);
    expect(created.knowledgeBaseIds).toEqual([]);
  });
});
