import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { assistantCreateSchema } from '@wbfm/shared/schemas';
import { createDatabase, createSettingsRepository, type DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher, type SecretCipher } from '../../secrets/cipher';
import { createModelService } from './model-service';
import { createProviderService } from './provider-service';
import { createSettingsService } from '../settings/settings-service';
import { createAssistantsService } from '../assistant/assistant-service';
import { createConversationService } from '../assistant/conversation-service';

/**
 * 删除模型/供应商后的悬空默认绑定清理。
 * assistants/conversations 的 model_id 有外键 SET NULL，
 * 但设置是 JSON（无外键），不清理会让新对话报「对话模型不存在」。
 */
describe('删除模型后的设置引用清理', () => {
  let db: DatabaseInstance;
  let cipher: SecretCipher;
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = mkdtempSync(join(tmpdir(), 'wbfm-model-ref-'));
    setDataRootForTest(tempRoot);
    db = createDatabase(':memory:');
    cipher = createWebCipher();
  });

  afterEach(() => {
    db.close();
    resetDataRootForTest();
  });

  function seedModel() {
    const providers = createProviderService({ db, cipher });
    const models = createModelService({ db, cipher });
    const settings = createSettingsService({ db, cipher });
    const provider = providers.create({
      name: '厂商',
      protocol: 'openai-compatible',
      baseUrl: 'https://api.x.com/v1',
      apiKey: 'sk-test',
    });
    const model = models.add(provider.id, {
      modelId: 'gpt-x',
      displayName: 'GPT-X',
      capabilities: ['chat'],
      contextWindow: 8192,
    });
    settings.update({ defaultChatModelId: model.id, intentClassifierModelId: model.id });
    expect(settings.get().defaultChatModelId).toBe(model.id);
    return { providers, models, settings, provider, model };
  }

  it('删除模型后清空默认模型设置', () => {
    const { models, settings, model } = seedModel();
    models.delete(model.id);
    expect(settings.get().defaultChatModelId).toBeNull();
    expect(settings.get().intentClassifierModelId).toBeNull();
  });

  it('删除供应商后清空其模型的默认绑定', () => {
    const { providers, settings, provider } = seedModel();
    providers.delete(provider.id);
    expect(settings.get().defaultChatModelId).toBeNull();
    expect(settings.get().intentClassifierModelId).toBeNull();
  });

  it('意图识别模型绑定不存在的模型时拒绝保存', () => {
    const { settings } = seedModel();
    expect(() => settings.update({ intentClassifierModelId: 'ghost-intent' })).toThrow(/意图识别模型不存在/);
  });

  it('v7.70：删除模型同时清理备用模型/阶段计划/工作流图内的悬空引用', () => {
    const { models, model } = seedModel();
    const plan = {
      steps: [
        { title: '阶段一', modelId: model.id, skillNames: [], goal: '', deliverables: '' },
        { title: '阶段二', modelId: null, skillNames: [], goal: '', deliverables: '' },
      ],
      activeStep: null,
    };
    const assistants = createAssistantsService({ db, cipher });
    const assistant = assistants.create(
      assistantCreateSchema.parse({ name: '模型引用助手', systemPrompt: 'x', stagePlan: plan }),
    );
    const conversation = createConversationService({ db, cipher }).create(assistant.id);
    db.prepare(
      `INSERT INTO character_cards(id, source, name, description, raw_markdown, parsed_json,
         default_emotion, voice, stage_plan_json, created_at, updated_at)
       VALUES ('card-stage', 'custom', '卡', 'd', '# x', '{}', 'calm', NULL, ?, 't', 't')`,
    ).run(JSON.stringify(plan));
    db.prepare(
      `INSERT INTO workflows(id, name, created_at, updated_at) VALUES ('wf-stage', 'wf', 't', 't')`,
    ).run();
    db.prepare(
      `INSERT INTO workflow_versions(id, workflow_id, version, graph_json, created_at)
       VALUES ('wv-stage', 'wf-stage', 1, ?, 't')`,
    ).run(
      JSON.stringify({
        nodes: [
          { id: 'n1', type: 'llm', position: { x: 0, y: 0 }, config: { modelId: model.id } },
          { id: 'n2', type: 'end', position: { x: 1, y: 0 }, config: {} },
        ],
        edges: [],
      }),
    );
    const settingsRepo = createSettingsRepository(db);
    settingsRepo.setJson('assistant-fallback-models', { [assistant.id]: model.id, keep: 'm-keep' });
    settingsRepo.setJson('conversation-fallback-models', { [conversation.id]: model.id, keep2: 'm-keep2' });
    settingsRepo.setJson('assistant-fallback-chains', {
      [assistant.id]: [model.id, 'm-keep'],
      other: [model.id],
    });

    models.delete(model.id);

    expect(settingsRepo.getJson('assistant-fallback-models', {})).toEqual({ keep: 'm-keep' });
    expect(settingsRepo.getJson('conversation-fallback-models', {})).toEqual({ keep2: 'm-keep2' });
    expect(settingsRepo.getJson('assistant-fallback-chains', {})).toEqual({
      [assistant.id]: ['m-keep'],
    });
    const planOf = (raw: string) =>
      (JSON.parse(raw) as { steps: Array<{ modelId: string | null }> }).steps[0]!.modelId;
    const assistantPlan = db
      .prepare('SELECT stage_plan_json AS plan FROM assistants WHERE id = ?')
      .get(assistant.id) as { plan: string };
    const cardPlan = db
      .prepare(`SELECT stage_plan_json AS plan FROM character_cards WHERE id = 'card-stage'`)
      .get() as { plan: string };
    const conversationPlan = db
      .prepare('SELECT plan_json AS plan FROM conversation_stage_plans WHERE conversation_id = ?')
      .get(conversation.id) as { plan: string };
    expect(planOf(assistantPlan.plan)).toBeNull();
    expect(planOf(cardPlan.plan)).toBeNull();
    expect(planOf(conversationPlan.plan)).toBeNull();
    const graph = JSON.parse(
      (db.prepare(`SELECT graph_json AS graph FROM workflow_versions WHERE id = 'wv-stage'`).get() as {
        graph: string;
      }).graph,
    ) as { nodes: Array<{ config: { modelId?: string | null } }> };
    expect(graph.nodes[0]!.config.modelId).toBeNull();
  });
});
