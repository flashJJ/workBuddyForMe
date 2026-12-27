import { describe, expect, it } from 'vitest';
import {
  createAssistantRepository,
  createDatabase,
  createModelRepository,
  createProviderRepository,
  createSettingsRepository,
} from '@wbfm/database';
import { PET_CHAT_ALLOWED_TOOLS } from '@wbfm/shared/schemas';
import type { Assistant } from '@wbfm/shared/types';
import { createWebCipher } from '../secrets/cipher';
import type { ServiceDeps } from '../services/base/deps';
import { createToolRuntime } from '../tools/tool-runtime';
import { wbfmExplainTool, wbfmHelpTool } from './tools';

function seed() {
  const db = createDatabase(':memory:');
  createSettingsRepository(db).setJson('app-settings', {});
  const provider = createProviderRepository(db).create({
    name: '供应',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.example.com/v1',
    apiKeyCipher: '',
    enabled: true,
    sortOrder: 0,
  });
  const model = createModelRepository(db).create({
    providerId: provider.id,
    modelId: 'chat-a',
    capabilities: ['chat'],
    contextWindow: 8000,
  });
  const assistant = createAssistantRepository(db).create({
    name: '工作助手',
    emoji: null,
    color: null,
    systemPrompt: '',
    temperature: 1,
    topP: 1,
    maxTokens: null,
    modelId: model.id,
    knowledgeBaseIds: [],
    enabledTools: ['current_time', 'web_search'],
    retrieveAlways: false,
    isBuiltin: false,
    sortOrder: 0,
  });
  const deps = { db, cipher: createWebCipher() } as unknown as ServiceDeps;
  return { db, deps, assistant };
}

describe('v7.56 桌宠指挥模式工具面边界（wbfm_help/describe/explain）', () => {
  it('ops 会话只暴露 wbfm_* + pet 工具；工作/私聊会话不可见不可调用', async () => {
    const { db, deps, assistant } = seed();
    try {
      const petDeps = {
        ...deps,
        pet: {
          capabilities: async () => ({
            version: 1,
            commands: [],
            expressions: [],
            motions: [],
          }),
          perform: async () => ({ ok: true }),
        },
      } as unknown as ServiceDeps;
      const runtime = createToolRuntime(petDeps);
      const opsView = runtime.buildToolsView(assistant, true, { conversationKind: 'ops' });
      expect(opsView.view.allowedTools).toEqual(
        expect.arrayContaining(['wbfm_help', 'wbfm_describe', 'wbfm_explain']),
      );
      expect(opsView.view.allowedTools).not.toContain('current_time');
      expect(opsView.view.allowedTools).not.toContain('web_search');
      expect([...opsView.map.keys()]).toEqual(
        expect.arrayContaining(['wbfm_help', 'wbfm_describe', 'wbfm_explain']),
      );

      const workView = runtime.buildToolsView(assistant, true, { conversationKind: 'work' });
      expect(workView.view.allowedTools).not.toContain('wbfm_help');
      // 私聊使用投影助手（仅 pet 工具）；即便传入原助手也绝不暴露 wbfm_*
      const petView = runtime.buildToolsView(assistant, true, { conversationKind: 'pet' });
      expect(petView.view.allowedTools).not.toContain('wbfm_help');
      const projected = runtime.buildToolsView(
        {
          ...assistant,
          enabledTools: [...PET_CHAT_ALLOWED_TOOLS],
          knowledgeBaseIds: [],
          memoryEnabled: false,
          skillNames: [],
        },
        true,
        { conversationKind: 'pet' },
      );
      expect(projected.view.allowedTools).not.toContain('current_time');
      expect(projected.view.allowedTools).not.toContain('wbfm_help');
      expect(projected.view.allowedTools).toEqual(expect.arrayContaining(['pet_perform']));

      const noBridge = await wbfmHelpTool.run({}, runtime.createDebugToolContext());
      expect(noBridge.ok).toBe(false);
      expect(noBridge.output).toContain('ops_unavailable');

      const opsCtx = runtime.createContext(assistant as Assistant, undefined, {
        conversationId: 'conv-ops',
        opsMode: true,
      });
      expect(opsCtx.ops).toBeDefined();
      const helpResult = await wbfmHelpTool.run({ category: 'work' }, opsCtx);
      expect(helpResult.ok).toBe(true);
      expect(helpResult.output).toContain('task.list');
      const explainResult = await wbfmExplainTool.run({ commandId: 'workspace.describe' }, opsCtx);
      expect(explainResult.ok).toBe(true);
      expect(explainResult.output).toContain('policyNote');

      // 普通会话不注入 Ops 桥
      const normalCtx = runtime.createContext(assistant as Assistant, undefined, {
        conversationId: 'conv-work',
      });
      expect(normalCtx.ops).toBeUndefined();
    } finally {
      db.close();
    }
  });

  it('指纹稳定性：ops 开关会改变来源指纹，关闭时与既有指纹材料一致', () => {
    const { db, deps, assistant } = seed();
    try {
      const runtime = createToolRuntime(deps);
      const work = runtime.buildToolsView(assistant, true, { conversationKind: 'work' });
      const workAgain = runtime.buildToolsView(assistant, true, { conversationKind: 'work' });
      expect(work.view.sourceFingerprint).toBe(workAgain.view.sourceFingerprint);
      const ops = runtime.buildToolsView(assistant, true, { conversationKind: 'ops' });
      expect(ops.view.sourceFingerprint).not.toBe(work.view.sourceFingerprint);
    } finally {
      db.close();
    }
  });
});
