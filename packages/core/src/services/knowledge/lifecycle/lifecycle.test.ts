import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createAgentRunRepository,
  createAssistantRepository,
  createDatabase,
  createKnowledgeRepository,
  createMcpServerRepository,
  createMeetingKnowledgeGrantRepo,
  createMeetingRepository,
  createProjectRepository,
  createSettingsRepository,
  createSkillStateRepository,
  createTaskRunCheckpointRepository,
  createToolPermissionRepository,
  createWorkflowRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import { createWebCipher } from '../../../secrets/cipher';
import { createSkillService } from '../../../skills';
import { createMcpRegistry } from '../../../mcp';
import type { ServiceDeps } from '../../base/deps';
import { createAssistantsService } from '../../assistant/assistant-service';
import { createConversationService } from '../../assistant/conversation-service';
import { createMemoryWorkspaceService } from '../../../workspace/memory/workspace-service';
import { createKnowledgeService } from '../knowledge-service';

const list = (value: unknown): string[] => JSON.parse(String(value)) as string[];

function makeAssistant(
  db: DatabaseInstance,
  overrides: { knowledgeBaseIds?: string[]; enabledTools?: string[]; skillNames?: string[] } = {},
) {
  return createAssistantRepository(db).create({
    name: '助手',
    emoji: null,
    color: null,
    systemPrompt: '',
    temperature: 1,
    topP: 1,
    maxTokens: null,
    modelId: null,
    knowledgeBaseIds: overrides.knowledgeBaseIds ?? [],
    enabledTools: overrides.enabledTools ?? [],
    skillNames: overrides.skillNames ?? [],
    retrieveAlways: false,
    isBuiltin: false,
    sortOrder: 0,
  });
}

function settingsOf(db: DatabaseInstance): Record<string, unknown> {
  return createSettingsRepository(db).getJson<Record<string, unknown>>('app-settings', {});
}

describe('v7.55 绑定引用生命周期（删除清理）', () => {
  let db: DatabaseInstance;
  let root: string;

  beforeEach(() => {
    db = createDatabase(':memory:');
    root = mkdtempSync(join(tmpdir(), 'wbfm-v755-'));
  });

  afterEach(() => {
    db.close();
    rmSync(root, { recursive: true, force: true });
  });

  it('知识库删除：同事务清理助手/项目/工作流节点/检查点/会议 grant/全局默认，并保留收紧语义', () => {
    const kbs = createKnowledgeRepository(db);
    const kb1 = kbs.create({ id: 'kb-1', name: '库1', chunkSize: 500, chunkOverlap: 80 });
    const kb2 = kbs.create({ id: 'kb-2', name: '库2', chunkSize: 500, chunkOverlap: 80 });
    const assistant = makeAssistant(db, { knowledgeBaseIds: [kb1.id, kb2.id] });
    const project = createProjectRepository(db).create({
      name: '项目',
      knowledgeBaseIds: [kb1.id],
      defaultAssistantId: assistant.id,
    });
    createSettingsRepository(db).setJson('app-settings', {
      globalDefaultKnowledgeBaseIds: [kb1.id, kb2.id],
    });
    const workflows = createWorkflowRepository(db);
    const wf = workflows.createWorkflow({ name: '工作流' });
    workflows.addVersion(wf.id, {
      nodes: [
        { id: 'start', type: 'start', position: { x: 0, y: 0 } },
        { id: 'agent', type: 'agent', position: { x: 1, y: 0 }, config: { knowledgeBaseIds: [kb1.id, kb2.id] } },
      ],
      edges: [],
    } as never);
    const agentRun = createAgentRunRepository(db).create({ assistantId: assistant.id, goal: 'g' });
    createTaskRunCheckpointRepository(db).upsert({
      agentRunId: agentRun.id,
      roundNo: 0,
      phase: 'executing',
      subtask: { title: 't', brief: 'b', acceptance: [], toolScopes: ['knowledge'], knowledgeBaseId: kb1.id },
      usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
    } as never);
    const meeting = createMeetingRepository(db).create({
      topic: '会议',
      memberIds: ['a'],
      mode: 'manual',
      modelId: null,
    });
    const grants = createMeetingKnowledgeGrantRepo(db);
    grants.update(meeting.id, { enabled: true, knowledgeBaseId: kb1.id, expectedVersion: 0 });

    createKnowledgeService({ db } as ServiceDeps).delete(kb1.id);

    const assistantRow = db
      .prepare('SELECT knowledge_base_ids FROM assistants WHERE id = ?')
      .get(assistant.id) as { knowledge_base_ids: string };
    expect(list(assistantRow.knowledge_base_ids)).toEqual([kb2.id]);
    expect(createProjectRepository(db).findById(project.id)?.knowledgeBaseIds).toEqual([]);
    expect(settingsOf(db).globalDefaultKnowledgeBaseIds).toEqual([kb2.id]);
    const graph = workflows.getCurrentVersion(wf.id)!.graph as {
      nodes: Array<{ id: string; config?: { knowledgeBaseIds?: string[] } }>;
    };
    expect(graph.nodes.find((node) => node.id === 'agent')?.config?.knowledgeBaseIds).toEqual([kb2.id]);
    const checkpoint = createTaskRunCheckpointRepository(db).getByRunId(agentRun.id);
    expect(checkpoint?.subtask?.knowledgeBaseId ?? null).toBeNull();
    expect(grants.get(meeting.id)).toMatchObject({
      enabled: false,
      knowledgeBaseId: null,
      grantVersion: 2,
    });

    createKnowledgeService({ db } as ServiceDeps).delete(kb2.id);
    const emptied = db
      .prepare('SELECT knowledge_base_ids FROM assistants WHERE id = ?')
      .get(assistant.id) as { knowledge_base_ids: string };
    expect(list(emptied.knowledge_base_ids)).toEqual([]);
    expect(settingsOf(db).globalDefaultKnowledgeBaseIds).toEqual([]);
    const scopes = settingsOf(db).assistantCapabilityScopes as Record<string, { knowledge?: string }>;
    expect(scopes[assistant.id]?.knowledge).toBe('none');
  });

  it('技能 / MCP / 助手删除清理：全局默认、助手勾选、项目收紧与默认助手', () => {
    const assistant = makeAssistant(db, {
      enabledTools: ['current_time', 'mcp:srv-a:tool1', 'mcp:srv-b:tool2'],
      skillNames: ['skill-a', 'skill-b'],
    });
    const project = createProjectRepository(db).create({
      name: '项目',
      defaultAssistantId: assistant.id,
      knowledgeBaseIds: [],
    });
    createSettingsRepository(db).setJson('app-settings', {
      globalDefaultSkillNames: ['skill-a', 'skill-b'],
      globalDefaultMcpServerNames: ['srv-a'],
      globalDefaultToolNames: ['current_time', 'mcp:srv-a:tool1'],
      assistantCapabilityScopes: { [assistant.id]: { tools: 'selected' } },
      projectCapabilityScopes: {
        [project.id]: {
          allowedSkills: ['skill-a', 'skill-b'],
          allowedTools: ['mcp:srv-a:tool1', 'current_time'],
        },
      },
    });
    const skillRepo = createSkillStateRepository(db);
    const skillA = skillRepo.create({ name: 'skill-a' });
    const skillB = skillRepo.create({ name: 'skill-b' });
    const skills = createSkillService({ db }, {
      skillsDir: join(root, 'skills'),
      versionsDir: join(root, 'skill-versions'),
      seedBuiltins: false,
    });
    skills.remove(skillA.id);
    const names = (column: 'skill_names' | 'enabled_tools') =>
      list(
        (db.prepare(`SELECT ${column} AS value FROM assistants WHERE id=?`).get(assistant.id) as { value: string }).value,
      );
    expect(names('skill_names')).toEqual(['skill-b']);
    expect(settingsOf(db).globalDefaultSkillNames).toEqual(['skill-b']);

    skills.remove(skillB.id);
    expect(names('skill_names')).toEqual([]);
    const scopes = settingsOf(db).assistantCapabilityScopes as Record<string, { skills?: string }>;
    expect(scopes[assistant.id]?.skills).toBe('none');
    const projectScopes = settingsOf(db).projectCapabilityScopes as Record<string, { allowedSkills?: string[] }>;
    expect(projectScopes[project.id]?.allowedSkills).toEqual(['skill-b']);

    const mcpCodec = {
      encrypt: (plaintext: string) => `test-enc:${plaintext}`,
      decrypt: (ciphertext: string) =>
        ciphertext.startsWith('test-enc:') ? ciphertext.slice('test-enc:'.length) : null,
    };
    const server = createMcpServerRepository(db, { codec: mcpCodec }).create({
      name: 'srv-a',
      transport: 'stdio',
      command: 'echo',
      args: [],
      enabled: false,
    });
    createMcpRegistry(db, { cipher: mcpCodec }).removeServer(server.id);
    expect(names('enabled_tools')).toEqual(['current_time', 'mcp:srv-b:tool2']);
    expect(settingsOf(db).globalDefaultMcpServerNames).toEqual([]);
    expect(settingsOf(db).globalDefaultToolNames).toEqual(['current_time']);

    createAssistantsService({ db, cipher: createWebCipher() }).delete(assistant.id);
    expect(createProjectRepository(db).findById(project.id)?.defaultAssistantId).toBeNull();
    expect(
      (settingsOf(db).assistantCapabilityScopes as Record<string, unknown>)[assistant.id],
    ).toBeUndefined();
  });

  it('v7.70：删除助手清会话覆盖/虚拟工作区/助手级工具授权；删除 MCP 清该服务器工具授权', () => {
    const cipher = createWebCipher();
    const count = (table: string): number =>
      (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
    const assistant = makeAssistant(db, { enabledTools: ['mcp:srv-a:tool1'] });
    const conversation = createConversationService({ db, cipher }).create(assistant.id);
    const settings = createSettingsRepository(db);
    settings.setJson('conversation-token-budgets', { [conversation.id]: 12000, keep: 1 });
    settings.setJson('conversation-fallback-models', { [conversation.id]: 'm-1', keep: 'm-2' });

    const workspace = createMemoryWorkspaceService({ db, cipher });
    workspace.write({ assistantId: assistant.id, path: '/memory/topics/a.md', content: '内容甲', actor: 'agent' });
    workspace.write({ assistantId: assistant.id, path: '/memory/topics/a.md', content: '内容乙', actor: 'agent' });
    expect(workspace.search(assistant.id, '内容').length).toBeGreaterThan(0);
    expect(count('memory_workspace_revisions')).toBeGreaterThan(0);

    const perms = createToolPermissionRepository(db);
    perms.create({ toolName: 'fetch_webpage', scope: `assistant:${assistant.id}`, action: 'allow' });
    perms.create({ toolName: 'fetch_webpage', scope: 'assistant:keep', action: 'allow' });

    createAssistantsService({ db, cipher }).delete(assistant.id);
    expect(settings.getJson('conversation-token-budgets', {})).toEqual({ keep: 1 });
    expect(settings.getJson('conversation-fallback-models', {})).toEqual({ keep: 'm-2' });
    expect(count('memory_workspace_nodes')).toBe(0);
    expect(count('memory_workspace_events')).toBe(0);
    expect(count('memory_workspace_revisions')).toBe(0);
    expect(count('memory_workspace_fts')).toBe(0);
    expect(count('memory_workspace_links')).toBe(0);
    expect(perms.list('fetch_webpage').map((row) => row.scope)).toEqual(['assistant:keep']);

    perms.create({ toolName: 'mcp:srv-a:tool1', scope: 'all', action: 'allow' });
    perms.create({ toolName: 'mcp:srv-a:tool2', scope: `assistant:${assistant.id}`, action: 'allow' });
    perms.create({ toolName: 'mcp:srv-b:tool1', scope: 'all', action: 'allow' });
    const mcpCodec = {
      encrypt: (plaintext: string) => `test-enc:${plaintext}`,
      decrypt: (ciphertext: string) =>
        ciphertext.startsWith('test-enc:') ? ciphertext.slice('test-enc:'.length) : null,
    };
    const server = createMcpServerRepository(db, { codec: mcpCodec }).create({
      name: 'srv-a',
      transport: 'stdio',
      command: 'echo',
      args: [],
      enabled: false,
    });
    createMcpRegistry(db, { cipher: mcpCodec }).removeServer(server.id);
    expect(perms.list('mcp:srv-a:tool1')).toEqual([]);
    expect(perms.list('mcp:srv-a:tool2')).toEqual([]);
    expect(perms.list('mcp:srv-b:tool1')).toHaveLength(1);
  });
});
