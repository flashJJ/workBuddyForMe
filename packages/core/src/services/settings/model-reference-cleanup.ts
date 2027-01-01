import { createSettingsRepository, type DatabaseInstance } from '@wbfm/database';

/** 设置 JSON 的存储键（与 settings-service 保持一致） */
const SETTINGS_KEY = 'app-settings';

/** 设置中可能指向模型的默认绑定键 */
const DEFAULT_MODEL_KEYS = [
  'defaultChatModelId',
  'defaultEmbeddingModelId',
  'compileModelId',
  'intentClassifierModelId',
] as const;
const FALLBACK_MAP_KEYS = [
  'assistant-fallback-models',
  'conversation-fallback-models',
] as const;
const FALLBACK_CHAIN_KEY = 'assistant-fallback-chains';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 清理阶段计划 JSON 中指向已删除模型的步骤（置 null，保留步骤结构） */
function stripPlanModelRefs(raw: unknown, removed: Set<string>): { changed: boolean; value?: unknown } {
  if (!isRecord(raw) || !Array.isArray(raw.steps)) return { changed: false };
  let changed = false;
  const steps = raw.steps.map((step) => {
    if (!isRecord(step)) return step;
    if (typeof step.modelId === 'string' && removed.has(step.modelId)) {
      changed = true;
      return { ...step, modelId: null };
    }
    return step;
  });
  return changed ? { changed: true, value: { ...raw, steps } } : { changed: false };
}

/** 清理 workflow_versions 图内 llm 节点 config.modelId 的悬空引用 */
function rewriteWorkflowModelRefs(db: DatabaseInstance, removed: Set<string>): void {
  const rows = db
    .prepare('SELECT id, graph_json FROM workflow_versions')
    .all() as Array<{ id: string; graph_json: string }>;
  const update = db.prepare('UPDATE workflow_versions SET graph_json = ? WHERE id = ?');
  for (const row of rows) {
    let graph: unknown;
    try {
      graph = JSON.parse(row.graph_json);
    } catch {
      continue;
    }
    if (!isRecord(graph) || !Array.isArray(graph.nodes)) continue;
    let changed = false;
    const nodes = graph.nodes.map((node) => {
      if (!isRecord(node) || !isRecord(node.config)) return node;
      const modelId = node.config.modelId;
      if (typeof modelId !== 'string' || !removed.has(modelId)) return node;
      changed = true;
      return { ...node, config: { ...node.config, modelId: null } };
    });
    if (changed) update.run(JSON.stringify({ ...graph, nodes }), row.id);
  }
}

function clearStagePlanTable(
  db: DatabaseInstance,
  table: 'assistants' | 'character_cards' | 'conversation_stage_plans',
  idColumn: 'id' | 'conversation_id',
  planColumn: 'stage_plan_json' | 'plan_json',
  removed: Set<string>,
): void {
  const rows = db
    .prepare(`SELECT ${idColumn} AS id, ${planColumn} AS plan FROM ${table} WHERE ${planColumn} IS NOT NULL`)
    .all() as Array<{ id: string; plan: string }>;
  const update = db.prepare(`UPDATE ${table} SET ${planColumn} = ? WHERE ${idColumn} = ?`);
  for (const row of rows) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(row.plan);
    } catch {
      continue;
    }
    const next = stripPlanModelRefs(parsed, removed);
    if (next.changed) update.run(JSON.stringify(next.value), row.id);
  }
}

/**
 * 删除模型/供应商后清理设置、阶段计划、备用链与工作流里的悬空模型绑定。
 *
 * assistants.model_id / conversations.model_id 有外键 ON DELETE SET NULL，
 * 但 settings/阶段计划/图节点是 JSON（无外键），不清理会让新对话报「对话模型不存在：<uuid>」，
 * 或新建会话时把已删模型写进 conversations.model_id 触发外键失败。
 */
export function clearDefaultModelReferences(
  db: DatabaseInstance,
  removedModelIds: readonly string[],
): void {
  if (removedModelIds.length === 0) return;
  const removed = new Set(removedModelIds);
  const repo = createSettingsRepository(db);
  const current = repo.getJson<Record<string, unknown>>(SETTINGS_KEY, {});
  const next = { ...current };
  let changed = false;
  for (const key of DEFAULT_MODEL_KEYS) {
    const value = next[key];
    if (typeof value === 'string' && removed.has(value)) {
      next[key] = null;
      changed = true;
    }
  }
  if (changed) repo.setJson(SETTINGS_KEY, next);

  for (const key of FALLBACK_MAP_KEYS) {
    const raw = repo.getJson<unknown>(key, {});
    if (!isRecord(raw)) continue;
    const filtered: Record<string, unknown> = {};
    let mapChanged = false;
    for (const [entryId, value] of Object.entries(raw)) {
      if (typeof value === 'string' && removed.has(value)) {
        mapChanged = true;
        continue;
      }
      filtered[entryId] = value;
    }
    if (mapChanged) repo.setJson(key, filtered);
  }
  const chains = repo.getJson<unknown>(FALLBACK_CHAIN_KEY, {});
  if (isRecord(chains)) {
    const filtered: Record<string, string[]> = {};
    let chainChanged = false;
    for (const [assistantId, value] of Object.entries(chains)) {
      if (!Array.isArray(value)) continue;
      const ids = value.filter(
        (item): item is string => typeof item === 'string' && !removed.has(item),
      );
      if (ids.length !== value.length) chainChanged = true;
      if (ids.length > 0) filtered[assistantId] = ids;
    }
    if (chainChanged) repo.setJson(FALLBACK_CHAIN_KEY, filtered);
  }

  clearStagePlanTable(db, 'assistants', 'id', 'stage_plan_json', removed);
  clearStagePlanTable(db, 'character_cards', 'id', 'stage_plan_json', removed);
  clearStagePlanTable(db, 'conversation_stage_plans', 'conversation_id', 'plan_json', removed);
  rewriteWorkflowModelRefs(db, removed);
}

const STAGE_PLAN_TABLES: ReadonlyArray<{
  table: 'assistants' | 'character_cards' | 'conversation_stage_plans';
  planColumn: 'stage_plan_json' | 'plan_json';
}> = [
  { table: 'assistants', planColumn: 'stage_plan_json' },
  { table: 'character_cards', planColumn: 'stage_plan_json' },
  { table: 'conversation_stage_plans', planColumn: 'plan_json' },
];

function collectPlanModelIds(raw: unknown, acc: Set<string>): void {
  if (!isRecord(raw) || !Array.isArray(raw.steps)) return;
  for (const step of raw.steps) {
    if (isRecord(step) && typeof step.modelId === 'string') acc.add(step.modelId);
  }
}

/**
 * v7.70 ARC-01：扫描当前库中“指向不存在模型”的引用 ID（设置默认/备用链/阶段计划/工作流图）。
 * 供备份恢复归一等场景复用；删除模型时调用方直接传 removed 列表。
 */
export function collectDanglingModelIds(db: DatabaseInstance): string[] {
  const existing = new Set(
    (db.prepare('SELECT id FROM models').all() as Array<{ id: string }>).map((row) => row.id),
  );
  const referenced = new Set<string>();
  const repo = createSettingsRepository(db);
  const current = repo.getJson<Record<string, unknown>>(SETTINGS_KEY, {});
  for (const key of DEFAULT_MODEL_KEYS) {
    const value = current[key];
    if (typeof value === 'string' && value) referenced.add(value);
  }
  for (const key of FALLBACK_MAP_KEYS) {
    const raw = repo.getJson<unknown>(key, {});
    if (!isRecord(raw)) continue;
    for (const value of Object.values(raw)) {
      if (typeof value === 'string' && value) referenced.add(value);
    }
  }
  const chains = repo.getJson<unknown>(FALLBACK_CHAIN_KEY, {});
  if (isRecord(chains)) {
    for (const value of Object.values(chains)) {
      if (!Array.isArray(value)) continue;
      for (const item of value) {
        if (typeof item === 'string' && item) referenced.add(item);
      }
    }
  }
  for (const { table, planColumn } of STAGE_PLAN_TABLES) {
    const rows = db
      .prepare(`SELECT ${planColumn} AS plan FROM ${table} WHERE ${planColumn} IS NOT NULL`)
      .all() as Array<{ plan: string }>;
    for (const row of rows) {
      try {
        collectPlanModelIds(JSON.parse(row.plan), referenced);
      } catch {
        /* 损坏 JSON 跳过（恢复阶段另有 schema 校验） */
      }
    }
  }
  const graphRows = db.prepare('SELECT graph_json FROM workflow_versions').all() as Array<{
    graph_json: string;
  }>;
  for (const row of graphRows) {
    try {
      const graph = JSON.parse(row.graph_json);
      if (!isRecord(graph) || !Array.isArray(graph.nodes)) continue;
      for (const node of graph.nodes) {
        if (isRecord(node) && isRecord(node.config) && typeof node.config.modelId === 'string') {
          referenced.add(node.config.modelId);
        }
      }
    } catch {
      /* 损坏图跳过 */
    }
  }
  return [...referenced].filter((id) => !existing.has(id)).sort();
}

/**
 * 备份恢复归一：目标机可能缺少备份来源的模型/供应商（模型与供应商不入档），
 * 清掉设置默认/备用链、阶段计划、工作流图中指向不存在模型的引用。
 * 返回被清除的悬空模型 ID 列表（用于测试/审计）。
 */
export function repairDanglingModelReferences(db: DatabaseInstance): string[] {
  const missing = collectDanglingModelIds(db);
  if (missing.length > 0) clearDefaultModelReferences(db, missing);
  return missing;
}
