import { createWorkflowRepository, createWorkflowRunRepository } from '@wbfm/database';
import { ApiError } from '@wbfm/shared/errors';
import type { WbfmOpsResult } from '@wbfm/shared/ops';
import type { ServiceDeps } from '../../../services/base/deps';
import { readOpsMcpEndpointConfig } from '../../mcp/endpoint-config';
import { buildOpsMcpManifest } from '../../mcp/manifest';
import {
  previewAssistantCreateCommand,
  previewAssistantUpdateCommand,
  runAssistantCreateCommand,
  runAssistantUpdateCommand,
} from '../automation/assistant';
import { previewScheduleCreate, runScheduleCreate } from '../automation/schedule';
import { fromError, str, type Args } from '../automation/shared';

/** v7.63：flow.describe / opsmcp.status 只读 + recipe.assistant-setup / recipe.reminder 复合场景 */

function readFail(commandId: string, reason: string, nextActions: string[], card: WbfmOpsResult['card']): WbfmOpsResult {
  return { ok: false, commandId, reason, nextActions, card };
}

function graphCounts(graph: unknown): { nodeCount: number; edgeCount: number } {
  const record = graph && typeof graph === 'object' ? (graph as { nodes?: unknown; edges?: unknown }) : {};
  return {
    nodeCount: Array.isArray(record.nodes) ? record.nodes.length : 0,
    edgeCount: Array.isArray(record.edges) ? record.edges.length : 0,
  };
}

export function runFlowDescribeRead(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  const workflowId = str(args, 'workflowId')?.trim() ?? '';
  if (!workflowId) return readFail(commandId, 'invalid_args', ['提供 workflowId'], 'describe');
  try {
    const repo = createWorkflowRepository(deps.db);
    const workflow = repo.getWorkflow(workflowId);
    if (!workflow) {
      return readFail(commandId, 'workflow_not_found', ['先调用 wbfm_explain 并传 commandId="workflow.list" 获取工作流 id'], 'describe');
    }
    const current = workflow.currentVersion > 0 ? repo.getCurrentVersion(workflowId) : null;
    const versions = repo.listVersions(workflowId).slice(0, 20).map((version) => ({
      version: version.version,
      publishedAt: version.publishedAt,
      createdAt: version.createdAt,
      ...graphCounts(version.graph),
    }));
    const recentRuns = createWorkflowRunRepository(deps.db)
      .listRuns({ workflowId, limit: 5 })
      .map((run) => ({
        id: run.id,
        status: run.status,
        trigger: run.trigger,
        createdAt: run.createdAt,
        finishedAt: run.finishedAt,
      }));
    return {
      ok: true,
      commandId,
      card: 'describe',
      data: {
        workflow: {
          id: workflow.id,
          name: workflow.name,
          status: workflow.status,
          currentVersion: workflow.currentVersion,
          publishedVersion: workflow.publishedVersion,
          updatedAt: workflow.updatedAt,
        },
        current: current ? { version: current.version, ...graphCounts(current.graph) } : null,
        versions,
        recentRuns,
      },
    };
  } catch (error) {
    return { ...fromError(commandId, error), card: 'describe' };
  }
}

export function runOpsMcpStatusRead(deps: ServiceDeps, commandId: string): WbfmOpsResult {
  const config = readOpsMcpEndpointConfig(deps.db);
  const manifest = buildOpsMcpManifest();
  return {
    ok: true,
    commandId,
    card: 'describe',
    data: {
      endpoint: '/api/ops/mcp',
      protocol: 'jsonrpc-2.0',
      allowedClients: config.allowedClients,
      tokenConfigured: Boolean(config.token),
      toolCount: manifest.tools.length,
      authNote:
        '启用条件：settings KV ops-mcp 同时配置 allowedClients（客户端 id 列表）与 token（≥16 字符）；请求需环回 Host + Bearer token + x-ops-mcp-client 头',
    },
  };
}

export function previewRecipeAssistantSetup(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  try {
    const assistantId = str(args, 'assistantId')?.trim();
    if (!assistantId && !str(args, 'name')?.trim()) {
      throw ApiError.validation('未提供 assistantId 时必须提供 name');
    }
    const stepCommandId = assistantId ? 'assistant.update' : 'assistant.create';
    const inner = assistantId
      ? previewAssistantUpdateCommand(deps, 'assistant.update', args)
      : previewAssistantCreateCommand(deps, 'assistant.create', args);
    if (!inner.ok) return inner;
    const data = inner.data as Record<string, unknown>;
    return {
      ok: true,
      commandId,
      card: 'preview',
      data: {
        recipe: 'assistant.setup',
        summary: data.summary ?? '将完成助手创建/调参',
        steps: [{ commandId: stepCommandId, args }],
        preview: data,
        risk: 'write',
      },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}

export function runRecipeAssistantSetup(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  const assistantId = str(args, 'assistantId')?.trim();
  if (!assistantId && !str(args, 'name')?.trim()) {
    return readFail(commandId, 'validation_error: 未提供 assistantId 时必须提供 name', ['补充 name 后重新预览'], 'result');
  }
  const stepCommandId = assistantId ? 'assistant.update' : 'assistant.create';
  const inner = assistantId
    ? runAssistantUpdateCommand(deps, 'assistant.update', args)
    : runAssistantCreateCommand(deps, 'assistant.create', args);
  if (!inner.ok) return inner;
  return {
    ok: true,
    commandId,
    card: 'result',
    data: {
      ...(inner.data as Record<string, unknown>),
      steps: [{ commandId: stepCommandId, status: 'ok' }],
    },
  };
}

export function previewRecipeReminder(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  const inner = previewScheduleCreate(deps, 'schedule.create', args);
  if (!inner.ok) return inner;
  const data = inner.data as Record<string, unknown>;
  return {
    ok: true,
    commandId,
    card: 'preview',
    data: {
      recipe: 'reminder',
      summary: data.summary ?? '将为助手创建提醒',
      steps: [{ commandId: 'schedule.create', args }],
      preview: data,
      risk: 'write',
    },
  };
}

export function runRecipeReminder(deps: ServiceDeps, commandId: string, args: Args): WbfmOpsResult {
  const inner = runScheduleCreate(deps, 'schedule.create', args);
  if (!inner.ok) return inner;
  return {
    ok: true,
    commandId,
    card: 'result',
    data: {
      ...(inner.data as Record<string, unknown>),
      steps: [{ commandId: 'schedule.create', status: 'ok' }],
    },
  };
}
