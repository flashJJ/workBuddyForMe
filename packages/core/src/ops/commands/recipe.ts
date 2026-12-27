import type { WbfmOpsResult } from '@wbfm/shared/ops';
import { createProjectService } from '../../services/assistant/service/project-service';
import type { ServiceDeps } from '../../services/base/deps';
import { str, strList, type Args } from './helpers';

/** v7.58：recipe.project-setup —— 复合场景展开为 project.create → project.update 原子步骤 */

export function previewProjectSetupCommand(
  _deps: ServiceDeps,
  commandId: string,
  args: Args,
): WbfmOpsResult {
  const steps = [
    { commandId: 'project.create', args: { name: str(args, 'name'), instructions: str(args, 'instructions') } },
    {
      commandId: 'project.update',
      args: {
        knowledgeBaseIds: strList(args, 'knowledgeBaseIds'),
        defaultAssistantId: str(args, 'defaultAssistantId'),
      },
    },
  ].filter((step) => Object.values(step.args).some((value) => value !== undefined));
  return {
    ok: true,
    commandId,
    card: 'preview',
    data: {
      recipe: 'project.setup',
      summary: `将创建项目「${str(args, 'name') ?? ''}」并完成 ${steps.length - 1} 项绑定`,
      steps,
      risk: 'write',
    },
  };
}

export function runProjectSetupCommand(
  deps: ServiceDeps,
  commandId: string,
  args: Args,
): WbfmOpsResult {
  const service = createProjectService(deps);
  const created = service.create({
    name: str(args, 'name') ?? '',
    ...(str(args, 'instructions') !== undefined ? { instructions: str(args, 'instructions')! } : {}),
  });
  const bindingPatch: Record<string, unknown> = {};
  if (strList(args, 'knowledgeBaseIds') !== undefined) bindingPatch.knowledgeBaseIds = strList(args, 'knowledgeBaseIds');
  if (str(args, 'defaultAssistantId') !== undefined) bindingPatch.defaultAssistantId = str(args, 'defaultAssistantId');
  if (Object.keys(bindingPatch).length === 0) {
    return {
      ok: true,
      commandId,
      card: 'result',
      data: {
        project: created,
        steps: [{ commandId: 'project.create', status: 'ok' }],
        actions: [
          { kind: 'open-ui', label: '打开项目查看', target: `/projects/${created.id}` },
          { kind: 'view-audit', label: '查看审计' },
        ],
      },
    };
  }
  try {
    const project = service.update(created.id, bindingPatch as never);
    return {
      ok: true,
      commandId,
      card: 'result',
      data: {
        project,
        steps: [
          { commandId: 'project.create', status: 'ok' },
          { commandId: 'project.update', status: 'ok' },
        ],
        actions: [
          { kind: 'open-ui', label: '打开项目查看', target: `/projects/${project.id}` },
          { kind: 'view-audit', label: '查看审计' },
        ],
      },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : '绑定失败';
    return {
      ok: false,
      commandId,
      reason: `validation_error: ${message}`,
      data: {
        createdProjectId: created.id,
        steps: [
          { commandId: 'project.create', status: 'ok' },
          { commandId: 'project.update', status: 'failed' },
        ],
      },
      nextActions: [`项目已创建（${created.id}）；请修正绑定参数后调用 project.update`],
    };
  }
}
