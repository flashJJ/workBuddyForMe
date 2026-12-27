import { describe, expect, it } from 'vitest';
import {
  buildOpsManual,
  buildOpsModePrompt,
  describeOpsCommand,
  findOpsCommand,
  listOpsCommands,
  OPS_CATEGORIES,
  OPS_COMMANDS,
  summarizeOpsCommand,
} from './index';
import { validateOpsArgs } from './index';

describe('v7.56 WBFM Ops 命令注册表（单一事实源）', () => {
  it('命令 id/别名唯一且声明完整（schema/风险/所需能力/确认/卡片/审计）', () => {
    const ids = OPS_COMMANDS.map((command) => command.id);
    expect(new Set(ids).size).toBe(ids.length);
    const aliases = OPS_COMMANDS.flatMap((command) => command.aliases);
    expect(new Set(aliases).size).toBe(aliases.length);
    expect(ids.some((id) => aliases.includes(id))).toBe(false);
    for (const command of OPS_COMMANDS) {
      expect(command.id).toMatch(/^[a-z]+\.[a-z-]+$/);
      expect(OPS_CATEGORIES).toContain(command.category);
      expect(command.title.length).toBeGreaterThan(0);
      expect(command.summary.length).toBeGreaterThan(0);
      expect(command.auditEvent).toBe('ops_command');
      expect(command.paramsSchema.type).toBe('object');
      expect(command.paramsSchema.additionalProperties).toBe(false);
      if (command.risk === 'read') {
        expect(command.requiredAbility).toBe('ops.read');
        expect(command.confirm).toBe('none');
        expect(command.card).toMatch(/^(list|describe|explain)$/);
      } else {
        expect(command.risk).toBe('write');
        expect(command.requiredAbility).toBe('ops.write');
        expect(command.confirm).toBe('token');
        expect(command.card).toBe('result');
      }
    }
    expect(OPS_COMMANDS.filter((command) => command.risk === 'read')).toHaveLength(32);
    expect(OPS_COMMANDS.filter((command) => command.risk === 'write')).toHaveLength(40);
    expect(OPS_COMMANDS.filter((command) => command.risk === 'write').map((c) => c.id)).toEqual(
      expect.arrayContaining([
        'project.create',
        'project.update',
        'assistant.update',
        'knowledge.create',
        'task.cancel',
        'config.set-global-defaults',
        'recipe.project-setup',
        'config.set-voice',
        'config.set-app',
        'mcp.set-server-enabled',
        'skill.set-enabled',
        'schedule.create',
        'schedule.update',
        'schedule.set-enabled',
        'schedule.remove',
        'assistant.create',
        'assistant.reorder',
        'knowledge.update',
        'document.reparse',
        'document.delete',
        'conversation.rename',
        'conversation.assign-project',
        'conversation.archive',
        'task.stop-all',
        'config.set-pet',
        'config.set-sound',
        'config.set-memory',
        'pet.say',
        'pet.act',
        'pet.stop',
        'pet.comfort',
        'background.set',
        'stage.set-preferences',
        'vrm.activate',
        'memory.consolidate',
        'self.update-profile',
        'trigger.set-enabled',
        'script.set-enabled',
        'recipe.assistant-setup',
        'recipe.reminder',
      ]),
    );
  });

  it('首批只读命令覆盖项目/助手/知识库/能力/任务/工作流/日程/工作目录', () => {
    const ids = OPS_COMMANDS.map((command) => command.id);
    for (const id of [
      'project.list',
      'project.describe',
      'assistant.list',
      'assistant.describe',
      'knowledge.list',
      'knowledge.describe',
      'capability.explain',
      'task.list',
      'workflow.list',
      'schedule.list',
      'workspace.describe',
    ]) {
      expect(ids).toContain(id);
    }
    const used = new Set(OPS_COMMANDS.map((command) => command.category));
    for (const category of used) expect(OPS_CATEGORIES).toContain(category);
    for (const category of ['project', 'assistant', 'knowledge', 'work', 'workspace', 'diagnostics']) {
      expect(used.has(category as never)).toBe(true);
    }
  });

  it('help/describe 查询走同一注册表，manual 与提示词由注册表生成且稳定', () => {
    expect(findOpsCommand('explain')?.id).toBe('capability.explain');
    expect(describeOpsCommand({ commandId: 'projects' })?.id).toBe('project.list');
    expect(describeOpsCommand({ commandId: 'nope' })).toBeNull();
    expect(listOpsCommands({ category: 'work' }).map((c) => c.id)).toEqual(
      expect.arrayContaining(['task.list', 'workflow.list', 'schedule.list', 'task.cancel']),
    );
    expect(listOpsCommands({ query: '知识库' }).map((c) => c.id)).toContain('knowledge.list');
    expect(summarizeOpsCommand(OPS_COMMANDS[0]!)).toMatchObject({
      id: 'project.list',
      risk: 'read',
    });

    const manual = buildOpsManual();
    expect(manual).toBe(buildOpsManual());
    expect(manual).toContain('# WBFM Ops 命令目录');
    for (const command of OPS_COMMANDS) expect(manual).toContain(command.id);
    const prompt = buildOpsModePrompt();
    expect(prompt).toContain('【WBFM 指挥模式】');
    expect(prompt).toContain(manual);
  });

  it('参数校验：必填/类型/未知字段/枚举', () => {
    const schema = OPS_COMMANDS.find((command) => command.id === 'project.describe')!.paramsSchema;
    expect(validateOpsArgs(schema, { projectId: 'p1' })).toBeNull();
    expect(validateOpsArgs(schema, {})).toContain('缺少必填参数：projectId');
    expect(validateOpsArgs(schema, { projectId: 1 })).toContain('参数 projectId 无效');
    expect(validateOpsArgs(schema, { projectId: 'p1', extra: true })).toContain('未知参数：extra');
  });
});
