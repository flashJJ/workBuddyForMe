import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createDatabase,
  createModelRepository,
  createProviderRepository,
  createSettingsRepository,
  createWorkflowRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import type { FlowGraph } from '@wbfm/shared/schemas';
import { createWebCipher } from '../../../../secrets/cipher';
import { ensureSeedData } from '../../../../services/base/seed';
import {
  collectDanglingModelIds,
  repairDanglingModelReferences,
} from '../../../../services/settings/model-reference-cleanup';
import { exportBackup, restoreBackup } from '../../../index';

describe('v7.70 ARC-01 备份恢复归一：悬空模型引用', () => {
  let root: string;
  let srcDb: DatabaseInstance;
  let dstDb: DatabaseInstance;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'wbfm-restore-model-refs-'));
    setDataRootForTest(root);
    srcDb = createDatabase(':memory:');
    dstDb = createDatabase(':memory:');
  });

  afterEach(() => {
    srcDb.close();
    dstDb.close();
    resetDataRootForTest();
    rmSync(root, { recursive: true, force: true });
  });

  it('设置默认/备用链、阶段计划与工作流图：清除目标机不存在的模型，保留存在的模型', () => {
    ensureSeedData(srcDb);
    const provider = createProviderRepository(srcDb).create({
      name: 'P',
      protocol: 'openai-compatible',
      baseUrl: 'https://x/v1',
      apiKeyCipher: null,
      enabled: true,
      sortOrder: 0,
    });
    const model = createModelRepository(srcDb).create({
      providerId: provider.id,
      modelId: 'chat',
      capabilities: ['chat'],
      contextWindow: null,
    });
    const settings = createSettingsRepository(srcDb);
    settings.setJson('app-settings', {
      defaultChatModelId: 'ghost-chat',
      defaultEmbeddingModelId: model.id,
      compileModelId: null,
    });
    settings.setJson('assistant-fallback-models', { a1: 'ghost-fallback', a2: model.id });
    settings.setJson('assistant-fallback-chains', {
      a1: ['ghost-chain', model.id],
      a2: ['ghost-only'],
    });
    const plan = (modelId: string) =>
      JSON.stringify({ steps: [{ title: '步骤', modelId }], activeStep: 0 });
    srcDb.prepare('UPDATE assistants SET stage_plan_json = ? WHERE id = ?').run(
      plan('ghost-chat'),
      'builtin-general',
    );
    srcDb
      .prepare('UPDATE character_cards SET stage_plan_json = ? WHERE id = ?')
      .run(plan('ghost-chain'), 'capable-colleague');
    const workflows = createWorkflowRepository(srcDb);
    const wf = workflows.createWorkflow({ name: '模型引用流' });
    const graph: FlowGraph = {
      nodes: [
        { id: 'start', type: 'start', position: { x: 0, y: 0 }, config: {} },
        { id: 'ghost', type: 'llm', position: { x: 100, y: 0 }, config: { modelId: 'ghost-chat' } },
        { id: 'valid', type: 'llm', position: { x: 200, y: 0 }, config: { modelId: model.id } },
        { id: 'end', type: 'end', position: { x: 300, y: 0 }, config: {} },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'ghost' },
        { id: 'e2', source: 'ghost', target: 'valid' },
        { id: 'e3', source: 'valid', target: 'end' },
      ],
    };
    workflows.addVersion(wf.id, graph);

    expect(collectDanglingModelIds(srcDb)).toEqual(['ghost-chain', 'ghost-chat', 'ghost-fallback', 'ghost-only']);
    const removed = repairDanglingModelReferences(srcDb);
    expect(removed).toEqual(['ghost-chain', 'ghost-chat', 'ghost-fallback', 'ghost-only']);
    expect(collectDanglingModelIds(srcDb)).toEqual([]);

    const app = settings.getJson<Record<string, unknown>>('app-settings', {});
    expect(app.defaultChatModelId).toBeNull();
    expect(app.defaultEmbeddingModelId).toBe(model.id);
    expect(settings.getJson('assistant-fallback-models', {})).toEqual({ a2: model.id });
    expect(settings.getJson('assistant-fallback-chains', {})).toEqual({ a1: [model.id] });
    const assistantPlan = JSON.parse(
      (srcDb.prepare('SELECT stage_plan_json AS p FROM assistants WHERE id = ?').get('builtin-general') as { p: string }).p,
    ) as { steps: Array<{ modelId: string | null }> };
    expect(assistantPlan.steps[0]?.modelId).toBeNull();
    const cardPlan = JSON.parse(
      (srcDb.prepare('SELECT stage_plan_json AS p FROM character_cards WHERE id = ?').get('capable-colleague') as { p: string }).p,
    ) as { steps: Array<{ modelId: string | null }> };
    expect(cardPlan.steps[0]?.modelId).toBeNull();
    const restoredGraph = workflows.getCurrentVersion(wf.id)!.graph;
    const byId = new Map(restoredGraph.nodes.map((node) => [node.id, node.config]));
    expect(byId.get('ghost')?.modelId).toBeNull();
    expect(byId.get('valid')?.modelId).toBe(model.id);
  });

  it('备份恢复 settings 轨：目标机没有备份里的模型时自动清空默认模型/备用链，不阻断恢复', async () => {
    ensureSeedData(srcDb);
    const settings = createSettingsRepository(srcDb);
    settings.setJson('app-settings', {
      defaultChatModelId: 'ghost-chat',
      defaultEmbeddingModelId: 'ghost-embed',
      compileModelId: null,
      intentClassifierModelId: null,
    });
    settings.setJson('assistant-fallback-models', { a1: 'ghost-chat' });
    settings.setJson('assistant-fallback-chains', { a1: ['ghost-chat'] });
    const { archive } = await exportBackup(
      { db: srcDb, cipher: createWebCipher() },
      { tracks: ['settings'] },
    );

    const result = await restoreBackup({ db: dstDb, cipher: createWebCipher() }, archive);
    expect(result.imported.settings).toBe(1);
    const dstSettings = createSettingsRepository(dstDb);
    const app = dstSettings.getJson<Record<string, unknown>>('app-settings', {});
    expect(app.defaultChatModelId).toBeNull();
    expect(app.defaultEmbeddingModelId).toBeNull();
    expect(dstSettings.getJson('assistant-fallback-models', {})).toEqual({});
    expect(dstSettings.getJson('assistant-fallback-chains', {})).toEqual({});
    expect(collectDanglingModelIds(dstDb)).toEqual([]);
  });
});
