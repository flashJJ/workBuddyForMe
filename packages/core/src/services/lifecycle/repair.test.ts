import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createAgentRunRepository,
  createAssistantRepository,
  createDatabase,
  createKnowledgeRepository,
  createMeetingKnowledgeGrantRepo,
  createMeetingRepository,
  createProjectRepository,
  createSettingsRepository,
  createSkillStateRepository,
  createTaskRunCheckpointRepository,
  createWorkflowRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import { repairDanglingBindings } from './repair';

const list = (value: unknown): string[] => JSON.parse(String(value)) as string[];

describe('v7.55 历史悬空引用幂等 repair', () => {
  let db: DatabaseInstance;

  beforeEach(() => {
    db = createDatabase(':memory:');
  });

  afterEach(() => {
    db.close();
  });

  function seedDangling() {
    createKnowledgeRepository(db).create({ id: 'kb-keep', name: '保留库', chunkSize: 500, chunkOverlap: 80 });
    createSkillStateRepository(db).create({ name: 'keep-skill' });
    const assistant = createAssistantRepository(db).create({
      name: '助手',
      emoji: null,
      color: null,
      systemPrompt: '',
      temperature: 1,
      topP: 1,
      maxTokens: null,
      modelId: null,
      knowledgeBaseIds: ['kb-gone'],
      enabledTools: ['current_time', 'mcp:gone:tool'],
      skillNames: ['skill-gone'],
      retrieveAlways: false,
      isBuiltin: false,
      sortOrder: 0,
    });
    const project = createProjectRepository(db).create({
      name: '悬空项目',
      knowledgeBaseIds: ['kb-gone'],
      defaultAssistantId: 'assistant-gone',
    });
    const workflows = createWorkflowRepository(db);
    const wf = workflows.createWorkflow({ name: '工作流' });
    workflows.addVersion(wf.id, {
      nodes: [
        { id: 'start', type: 'start', position: { x: 0, y: 0 } },
        { id: 'agent', type: 'agent', position: { x: 1, y: 0 }, config: { knowledgeBaseIds: ['kb-gone', 'kb-keep'] } },
      ],
      edges: [],
    } as never);
    const agentRun = createAgentRunRepository(db).create({ assistantId: assistant.id, goal: 'g' });
    createTaskRunCheckpointRepository(db).upsert({
      agentRunId: agentRun.id,
      roundNo: 0,
      phase: 'planning',
      subtask: { title: 't', brief: 'b', acceptance: [], knowledgeBaseId: 'kb-gone' },
      usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
    } as never);
    const meeting = createMeetingRepository(db).create({
      topic: '会议',
      memberIds: ['a'],
      mode: 'manual',
      modelId: null,
    });
    createMeetingKnowledgeGrantRepo(db).upsertRestored({
      meetingId: meeting.id,
      enabled: true,
      knowledgeBaseId: 'kb-gone',
      grantVersion: 1,
    });
    createSettingsRepository(db).setJson('app-settings', {
      globalDefaultKnowledgeBaseIds: ['kb-gone', 'kb-keep'],
      globalDefaultSkillNames: ['skill-gone'],
      globalDefaultMcpServerNames: ['gone-server'],
      globalDefaultToolNames: ['current_time', 'mcp:gone:tool'],
      assistantCapabilityScopes: { 'ghost-assistant': { skills: 'selected' } },
      projectCapabilityScopes: {
        [project.id]: {
          allowedSkills: ['skill-gone', 'keep-skill'],
          allowedTools: ['mcp:gone:tool', 'current_time'],
        },
      },
    });
    return { assistant, project, workflows, wf, agentRun, meeting };
  }

  it('一次归一清理全部悬空引用并保留现存绑定；二次调用零变更', () => {
    const ctx = seedDangling();
    expect(repairDanglingBindings(db)).toEqual({
      assistants: 1,
      projects: 1,
      workflowVersions: 1,
      checkpoints: 1,
      meetingGrants: 1,
      settings: true,
    });
    const assistantRow = db
      .prepare('SELECT knowledge_base_ids, skill_names, enabled_tools FROM assistants WHERE id=?')
      .get(ctx.assistant.id) as { knowledge_base_ids: string; skill_names: string; enabled_tools: string };
    expect(list(assistantRow.knowledge_base_ids)).toEqual([]);
    expect(list(assistantRow.skill_names)).toEqual([]);
    expect(list(assistantRow.enabled_tools)).toEqual(['current_time']);
    expect(createProjectRepository(db).findById(ctx.project.id)).toMatchObject({
      knowledgeBaseIds: [],
      defaultAssistantId: null,
    });
    const graph = ctx.workflows.getCurrentVersion(ctx.wf.id)!.graph as {
      nodes: Array<{ id: string; config?: { knowledgeBaseIds?: string[] } }>;
    };
    expect(graph.nodes.find((node) => node.id === 'agent')?.config?.knowledgeBaseIds).toEqual(['kb-keep']);
    const checkpoint = createTaskRunCheckpointRepository(db).getByRunId(ctx.agentRun.id);
    expect(checkpoint?.subtask?.knowledgeBaseId ?? null).toBeNull();
    expect(createMeetingKnowledgeGrantRepo(db).get(ctx.meeting.id)).toMatchObject({
      enabled: false,
      knowledgeBaseId: null,
      grantVersion: 2,
    });
    const settings = createSettingsRepository(db).getJson<Record<string, unknown>>('app-settings', {});
    expect(settings.globalDefaultKnowledgeBaseIds).toEqual(['kb-keep']);
    expect(settings.globalDefaultSkillNames).toEqual([]);
    expect(settings.globalDefaultMcpServerNames).toEqual([]);
    expect(settings.globalDefaultToolNames).toEqual(['current_time']);
    const scopes = settings.assistantCapabilityScopes as Record<string, Record<string, string>>;
    expect(scopes['ghost-assistant']).toBeUndefined();
    expect(scopes[ctx.assistant.id]).toMatchObject({ knowledge: 'none', skills: 'none' });
    const projectScopes = settings.projectCapabilityScopes as Record<
      string,
      { allowedSkills?: string[]; allowedTools?: string[] }
    >;
    expect(projectScopes[ctx.project.id]).toMatchObject({
      allowedSkills: ['keep-skill'],
      allowedTools: ['current_time'],
    });

    expect(repairDanglingBindings(db)).toEqual({
      assistants: 0,
      projects: 0,
      workflowVersions: 0,
      checkpoints: 0,
      meetingGrants: 0,
      settings: false,
    });
  });
});
