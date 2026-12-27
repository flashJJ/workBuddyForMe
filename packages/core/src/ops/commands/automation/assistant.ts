import {
  createAssistantRepository,
  createKnowledgeRepository,
  createModelRepository,
} from '@wbfm/database';
import { ApiError } from '@wbfm/shared/errors';
import { assistantCreateSchema, assistantUpdateSchema } from '@wbfm/shared/schemas';
import type { WbfmOpsResult } from '@wbfm/shared/ops';
import { createAssistantsService } from '../../../services/assistant/assistant-service';
import type { ServiceDeps } from '../../../services/base/deps';
import { bool, diffFields, fail, fromError, num, parseWith, str, strList, type Args } from './shared';

/** v7.61：assistant.create / assistant.update（扩展字段）/ assistant.reorder */

const ASSISTANT_NOT_FOUND = ['先调用 wbfm_explain 并传 commandId="assistant.list" 获取可用助手 id'];

function validateBindings(deps: ServiceDeps, modelId: string | null | undefined, knowledgeBaseIds: string[] | undefined) {
  if (typeof modelId === 'string' && modelId.length > 0 && !createModelRepository(deps.db).findById(modelId)) {
    throw ApiError.validation(`绑定的模型不存在：${modelId}`);
  }
  if (knowledgeBaseIds) {
    const kbRepo = createKnowledgeRepository(deps.db);
    for (const kbId of knowledgeBaseIds) {
      if (!kbRepo.findById(kbId)) throw ApiError.validation(`绑定的知识库不存在：${kbId}`);
    }
  }
}

const UPDATE_KEYS = [
  'name',
  'emoji',
  'color',
  'temperature',
  'topP',
  'maxTokens',
  'retrieveAlways',
  'expressionEnabled',
  'knowledgeBaseIds',
  'enabledTools',
  'skillNames',
  'memoryEnabled',
  'modelId',
] as const;

function buildUpdatePatch(args: Args) {
  const patch: Record<string, unknown> = {};
  if (str(args, 'name') !== undefined) patch.name = str(args, 'name');
  if (str(args, 'emoji') !== undefined) patch.emoji = str(args, 'emoji') === '' ? null : str(args, 'emoji');
  if (str(args, 'color') !== undefined) patch.color = str(args, 'color') === '' ? null : str(args, 'color');
  if (num(args, 'temperature') !== undefined) patch.temperature = num(args, 'temperature');
  if (num(args, 'topP') !== undefined) patch.topP = num(args, 'topP');
  if (num(args, 'maxTokens') !== undefined) patch.maxTokens = num(args, 'maxTokens');
  if (bool(args, 'retrieveAlways') !== undefined) patch.retrieveAlways = bool(args, 'retrieveAlways');
  if (bool(args, 'expressionEnabled') !== undefined) patch.expressionEnabled = bool(args, 'expressionEnabled');
  if (strList(args, 'knowledgeBaseIds') !== undefined) patch.knowledgeBaseIds = strList(args, 'knowledgeBaseIds');
  if (strList(args, 'enabledTools') !== undefined) patch.enabledTools = strList(args, 'enabledTools');
  if (strList(args, 'skillNames') !== undefined) patch.skillNames = strList(args, 'skillNames');
  if (bool(args, 'memoryEnabled') !== undefined) patch.memoryEnabled = bool(args, 'memoryEnabled');
  if (str(args, 'modelId') !== undefined) patch.modelId = str(args, 'modelId');
  return parseWith(assistantUpdateSchema, patch);
}

export function previewAssistantUpdateCommand(
  deps: ServiceDeps,
  commandId: string,
  args: Args,
): WbfmOpsResult {
  try {
    const assistantId = str(args, 'assistantId') ?? '';
    const existing = createAssistantRepository(deps.db).findById(assistantId);
    if (!existing) return fail(commandId, 'assistant_not_found', ASSISTANT_NOT_FOUND);
    const patch = buildUpdatePatch(args) as Record<string, unknown>;
    validateBindings(deps, patch.modelId as string | undefined, patch.knowledgeBaseIds as string[] | undefined);
    const before: Record<string, unknown> = {
      name: existing.name,
      emoji: existing.emoji,
      color: existing.color,
      temperature: existing.temperature,
      topP: existing.topP,
      maxTokens: existing.maxTokens,
      retrieveAlways: existing.retrieveAlways,
      expressionEnabled: existing.expressionEnabled,
      knowledgeBaseIds: existing.knowledgeBaseIds,
      enabledTools: existing.enabledTools,
      skillNames: existing.skillNames,
      memoryEnabled: existing.memoryEnabled,
      modelId: existing.modelId ?? '',
    };
    const after: Record<string, unknown> = { ...before, ...patch };
    if (patch.modelId === null) after.modelId = '';
    const changes = diffFields(before, after, UPDATE_KEYS.filter((key) => patch[key] !== undefined));
    return {
      ok: true,
      commandId,
      card: 'preview',
      data: {
        action: 'update',
        entity: 'assistant',
        targetId: assistantId,
        summary: changes.length > 0 ? `将更新助手「${existing.name}」的 ${changes.map((item) => item.field).join('、')}` : '未检测到变更',
        changes,
        risk: 'write',
      },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}

export function runAssistantUpdateCommand(
  deps: ServiceDeps,
  commandId: string,
  args: Args,
): WbfmOpsResult {
  try {
    const assistantId = str(args, 'assistantId') ?? '';
    const patch = buildUpdatePatch(args);
    const assistant = createAssistantsService(deps).update(assistantId, patch);
    return {
      ok: true,
      commandId,
      card: 'result',
      data: {
        assistant,
        actions: [
          { kind: 'open-ui', label: '打开助手设置', target: '/settings' },
          { kind: 'view-audit', label: '查看审计' },
        ],
      },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}

function buildCreateInput(args: Args) {
  const candidate: Record<string, unknown> = { name: str(args, 'name') ?? '' };
  if (str(args, 'emoji') !== undefined) candidate.emoji = str(args, 'emoji');
  if (str(args, 'color') !== undefined) candidate.color = str(args, 'color');
  if (str(args, 'modelId') !== undefined) candidate.modelId = str(args, 'modelId');
  if (strList(args, 'knowledgeBaseIds') !== undefined) candidate.knowledgeBaseIds = strList(args, 'knowledgeBaseIds');
  if (strList(args, 'enabledTools') !== undefined) candidate.enabledTools = strList(args, 'enabledTools');
  if (strList(args, 'skillNames') !== undefined) candidate.skillNames = strList(args, 'skillNames');
  if (bool(args, 'memoryEnabled') !== undefined) candidate.memoryEnabled = bool(args, 'memoryEnabled');
  if (num(args, 'temperature') !== undefined) candidate.temperature = num(args, 'temperature');
  if (num(args, 'topP') !== undefined) candidate.topP = num(args, 'topP');
  if (num(args, 'maxTokens') !== undefined) candidate.maxTokens = num(args, 'maxTokens');
  return parseWith(assistantCreateSchema, candidate);
}

export function previewAssistantCreateCommand(
  deps: ServiceDeps,
  commandId: string,
  args: Args,
): WbfmOpsResult {
  try {
    const input = buildCreateInput(args);
    validateBindings(deps, input.modelId, input.knowledgeBaseIds);
    const duplicate = createAssistantRepository(deps.db)
      .list()
      .some((assistant) => assistant.name.trim() === input.name.trim());
    return {
      ok: true,
      commandId,
      card: 'preview',
      data: {
        action: 'create',
        entity: 'assistant',
        summary: duplicate ? `将创建同名助手「${input.name}」（当前已存在同名助手）` : `将创建助手「${input.name}」`,
        effects: {
          name: input.name,
          emoji: input.emoji,
          color: input.color,
          modelId: input.modelId,
          knowledgeBaseIds: input.knowledgeBaseIds,
          enabledTools: input.enabledTools,
          skillNames: input.skillNames,
          memoryEnabled: input.memoryEnabled,
          temperature: input.temperature,
          topP: input.topP,
          maxTokens: input.maxTokens,
        },
        risk: 'write',
      },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}

export function runAssistantCreateCommand(
  deps: ServiceDeps,
  commandId: string,
  args: Args,
): WbfmOpsResult {
  try {
    const input = buildCreateInput(args);
    const assistant = createAssistantsService(deps).create(input);
    return {
      ok: true,
      commandId,
      card: 'result',
      data: {
        assistant,
        actions: [
          { kind: 'open-ui', label: '打开助手设置', target: '/settings' },
          { kind: 'view-audit', label: '查看审计' },
        ],
      },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}

function resolveReorder(deps: ServiceDeps, args: Args) {
  const orderedIds = [...new Set(strList(args, 'orderedIds') ?? [])];
  const current = createAssistantRepository(deps.db).list();
  const currentIds = current.map((assistant) => assistant.id).sort();
  const incoming = [...orderedIds].sort();
  if (currentIds.length !== incoming.length || currentIds.some((id, index) => id !== incoming[index])) {
    throw ApiError.validation(`排序列表与现有助手不一致（当前 ${currentIds.length} 个助手，需完整包含全部 id 且不重复）`);
  }
  const nameById = new Map(current.map((assistant) => [assistant.id, assistant.name]));
  return {
    orderedIds,
    before: current.map((assistant) => assistant.id),
    beforeNames: current.map((assistant) => assistant.name),
    afterNames: orderedIds.map((id) => nameById.get(id) ?? id),
  };
}

export function previewAssistantReorderCommand(
  deps: ServiceDeps,
  commandId: string,
  args: Args,
): WbfmOpsResult {
  try {
    const resolved = resolveReorder(deps, args);
    const changed = JSON.stringify(resolved.before) !== JSON.stringify(resolved.orderedIds);
    return {
      ok: true,
      commandId,
      card: 'preview',
      data: {
        action: 'reorder',
        entity: 'assistant',
        summary: changed ? `将重排 ${resolved.orderedIds.length} 个助手的展示顺序` : '助手顺序未变化（执行将不修改任何内容）',
        changes: changed ? [{ field: 'order', before: resolved.beforeNames, after: resolved.afterNames }] : [],
        risk: 'write',
      },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}

export function runAssistantReorderCommand(
  deps: ServiceDeps,
  commandId: string,
  args: Args,
): WbfmOpsResult {
  try {
    const resolved = resolveReorder(deps, args);
    const updated = createAssistantsService(deps).reorder(resolved.orderedIds);
    return {
      ok: true,
      commandId,
      card: 'result',
      data: {
        orderedIds: resolved.orderedIds,
        assistants: updated.map((assistant) => ({ id: assistant.id, name: assistant.name, sortOrder: assistant.sortOrder })),
        actions: [{ kind: 'view-audit', label: '查看审计' }],
      },
    };
  } catch (error) {
    return fromError(commandId, error);
  }
}
