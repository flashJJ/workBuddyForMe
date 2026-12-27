import { describe, expect, it, vi } from 'vitest';
import {
  createDatabase,
  createModelRepository,
  createProviderRepository,
  createSettingsRepository,
} from '@wbfm/database';
import { createWebCipher } from '../../secrets/cipher';
import type { ServiceDeps } from '../../services/base/deps';
import { createSettingsService } from '../../services/settings';
import { readVoiceSettings } from '../../voice/voice-settings';
import { createOpsRuntime } from '../execute';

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
  const chatModel = createModelRepository(db).create({
    providerId: provider.id,
    modelId: 'chat-a',
    capabilities: ['chat'],
    contextWindow: 8000,
  });
  const embedModel = createModelRepository(db).create({
    providerId: provider.id,
    modelId: 'embed-a',
    capabilities: ['embedding'],
    contextWindow: 8000,
  });
  const skillRow = { id: 's1', name: '技能一', enabled: true, sourcePath: '', manifest: null, error: null, exists: true };
  const setEnabled = vi.fn((id: string, enabled: boolean) => ({ ...skillRow, id, enabled }));
  const skills = {
    list: () => [skillRow],
    setEnabled,
  } as unknown as ServiceDeps['skills'];
  const serverRow = { id: 'm1', name: '服务器一', enabled: false, status: 'disconnected', statusDetail: null, toolCount: 0 };
  const updateServer = vi.fn((id: string, fields: { enabled?: boolean }) => ({
    ...serverRow,
    id,
    enabled: fields.enabled ?? serverRow.enabled,
  }));
  const mcp = {
    getServerInfos: () => [serverRow],
    updateServer,
  } as unknown as ServiceDeps['mcp'];
  const deps = { db, cipher: createWebCipher(), skills, mcp } as ServiceDeps;
  return { db, deps, chatModel, embedModel, setEnabled, updateServer };
}

type PreviewData = {
  changes?: Array<{ field: string; before: unknown; after: unknown }>;
  confirm?: { token: string };
};

describe('v7.60 Ops 配置扩展：config.describe / set-voice / set-app', () => {
  it('config.describe 只读汇总常规设置、语音/桌宠与技能/MCP 状态', async () => {
    const ctx = seed();
    try {
      const runtime = createOpsRuntime(ctx.deps);
      const result = await runtime.execute('config.describe', {}, { conversationId: 'conv-cfg' });
      expect(result.ok).toBe(true);
      const data = result.data as {
        app: { theme: string; defaultChatModelId: string | null };
        voice: { ttsSpeed: number; petQuietMode: boolean };
        skills: Array<{ id: string; enabled: boolean }>;
        mcpServers: Array<{ id: string; enabled: boolean }>;
      };
      expect(data.app.theme).toBeTruthy();
      expect(data.voice.ttsSpeed).toBeGreaterThan(0);
      expect(data.voice.petQuietMode).toBe(false);
      expect(data.skills).toEqual([{ id: 's1', name: '技能一', enabled: true, available: true }]);
      expect(data.mcpServers).toEqual([
        { id: 'm1', name: '服务器一', enabled: false, status: 'disconnected', toolCount: 0 },
      ]);
      expect(JSON.stringify(data)).not.toContain('modelsDir');
    } finally {
      ctx.db.close();
    }
  });

  it('config.set-voice 预览差异并写入 voice KV；越界语速在预览阶段被拒', async () => {
    const ctx = seed();
    try {
      const runtime = createOpsRuntime(ctx.deps);
      const context = { conversationId: 'conv-voice' };
      const args = { ttsSpeed: 1.4, petQuietMode: true };
      const preview = await runtime.preview({ commandId: 'config.set-voice', args }, context);
      expect(preview.ok).toBe(true);
      const data = preview.data as PreviewData;
      expect(data.changes).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ field: 'ttsSpeed', after: 1.4 }),
          expect.objectContaining({ field: 'petQuietMode', after: true }),
        ]),
      );
      const executed = await runtime.executeWrite(
        { commandId: 'config.set-voice', args, confirmToken: data.confirm!.token },
        context,
      );
      expect(executed.ok).toBe(true);
      const saved = readVoiceSettings(createSettingsRepository(ctx.db));
      expect(saved.ttsSpeed).toBe(1.4);
      expect(saved.petQuietMode).toBe(true);

      const bad = await runtime.preview({ commandId: 'config.set-voice', args: { ttsSpeed: 9 } }, context);
      expect(bad.ok).toBe(false);
      expect(String(bad.reason)).toContain('validation_error');
    } finally {
      ctx.db.close();
    }
  });

  it('config.set-app 修改主题/气泡模式/默认模型；未知模型拒绝，空字符串清除默认', async () => {
    const ctx = seed();
    try {
      const runtime = createOpsRuntime(ctx.deps);
      const context = { conversationId: 'conv-app' };
      const args = { theme: 'dark', workBubbleMode: 'always', defaultChatModelId: ctx.chatModel.id };
      const preview = await runtime.preview({ commandId: 'config.set-app', args }, context);
      expect(preview.ok).toBe(true);
      const data = preview.data as PreviewData;
      expect(data.changes).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ field: 'theme', after: 'dark' }),
          expect.objectContaining({ field: 'workBubbleMode', after: 'always' }),
          expect.objectContaining({ field: 'defaultChatModelId', after: ctx.chatModel.id }),
        ]),
      );
      const executed = await runtime.executeWrite(
        { commandId: 'config.set-app', args, confirmToken: data.confirm!.token },
        context,
      );
      expect(executed.ok).toBe(true);
      const saved = createSettingsService(ctx.deps).get();
      expect(saved.theme).toBe('dark');
      expect(saved.workBubbleMode).toBe('always');
      expect(saved.defaultChatModelId).toBe(ctx.chatModel.id);

      const bad = await runtime.preview(
        { commandId: 'config.set-app', args: { defaultChatModelId: 'ghost-model' } },
        context,
      );
      expect(bad.ok).toBe(false);
      expect(String(bad.reason)).toContain('默认对话模型不存在');

      const clearArgs = { defaultChatModelId: '' };
      const clearPreview = await runtime.preview({ commandId: 'config.set-app', args: clearArgs }, context);
      expect(clearPreview.ok).toBe(true);
      const clearExecuted = await runtime.executeWrite(
        { commandId: 'config.set-app', args: clearArgs, confirmToken: (clearPreview.data as PreviewData).confirm!.token },
        context,
      );
      expect(clearExecuted.ok).toBe(true);
      expect(createSettingsService(ctx.deps).get().defaultChatModelId).toBeNull();
      expect(ctx.embedModel.id).toBeTruthy();
    } finally {
      ctx.db.close();
    }
  });
});

describe('v7.60 Ops 配置扩展：技能与 MCP 服务器启停', () => {
  it('skill.set-enabled 支持按名称解析、预览差异并调用技能服务', async () => {
    const ctx = seed();
    try {
      const runtime = createOpsRuntime(ctx.deps);
      const context = { conversationId: 'conv-skill' };
      const args = { skill: '技能一', enabled: false };
      const preview = await runtime.preview({ commandId: 'skill.set-enabled', args }, context);
      expect(preview.ok).toBe(true);
      const data = preview.data as PreviewData;
      expect(data.changes).toEqual([{ field: 'enabled', before: true, after: false }]);
      const executed = await runtime.executeWrite(
        { commandId: 'skill.set-enabled', args, confirmToken: data.confirm!.token },
        context,
      );
      expect(executed.ok).toBe(true);
      expect(ctx.setEnabled).toHaveBeenCalledWith('s1', false);
      const missing = await runtime.preview(
        { commandId: 'skill.set-enabled', args: { skill: '不存在', enabled: true } },
        context,
      );
      expect(missing.ok).toBe(false);
      expect(missing.reason).toBe('skill_not_found');
    } finally {
      ctx.db.close();
    }
  });

  it('mcp.set-server-enabled 支持按名称解析并调用 MCP 注册表', async () => {
    const ctx = seed();
    try {
      const runtime = createOpsRuntime(ctx.deps);
      const context = { conversationId: 'conv-mcp' };
      const args = { server: '服务器一', enabled: true };
      const preview = await runtime.preview({ commandId: 'mcp.set-server-enabled', args }, context);
      expect(preview.ok).toBe(true);
      const data = preview.data as PreviewData;
      expect(data.changes).toEqual([{ field: 'enabled', before: false, after: true }]);
      const executed = await runtime.executeWrite(
        { commandId: 'mcp.set-server-enabled', args, confirmToken: data.confirm!.token },
        context,
      );
      expect(executed.ok).toBe(true);
      expect(ctx.updateServer).toHaveBeenCalledWith('m1', { enabled: true });
      const missing = await runtime.preview(
        { commandId: 'mcp.set-server-enabled', args: { server: '不存在', enabled: true } },
        context,
      );
      expect(missing.ok).toBe(false);
      expect(missing.reason).toBe('mcp_server_not_found');
    } finally {
      ctx.db.close();
    }
  });
});
