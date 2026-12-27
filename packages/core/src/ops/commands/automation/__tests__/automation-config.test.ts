import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSettingsRepository } from '@wbfm/database';
import type { ServiceDeps } from '../../../../services/base/deps';
import { createSettingsService } from '../../../../services/settings';
import { readVoiceSettings } from '../../../../voice/voice-settings';
import { createOpsRuntime } from '../../../execute';
import { cleanupTempState, seed, type PreviewData } from './fixtures';

afterEach(cleanupTempState);

describe('v7.61 Ops 日常代办：配置偏好与只读查询', () => {
  it('config.set-pet / set-sound / set-memory 写入双存储并拒绝越界值；mcp.tools / skill.describe / flowrun.list 可读', async () => {
    const ctx = seed();
    try {
      const tools = [
        {
          serverName: '文件服务器',
          name: 'list_files',
          qualifiedName: 'mcp:文件服务器:list_files',
          description: '列出文件',
          inputSchema: {},
        },
      ];
      const skill = {
        id: 's1',
        name: '会议技能',
        enabled: true,
        sourcePath: '/tmp/skill',
        manifest: {
          name: '会议技能',
          description: '整理会议纪要',
          version: '1.0.0',
          permissions: ['read'],
          promptTemplates: [{ name: 'tpl', order: 1, content: '秘密提示词' }],
          allowedTools: ['current_time'],
          examples: [],
        },
        error: null,
        exists: true,
      };
      const deps = {
        ...ctx.deps,
        mcp: {
          getServerInfos: () => [{ id: 'm1', name: '文件服务器' }],
          getTools: () => tools,
        },
        skills: { list: () => [skill], setEnabled: vi.fn() },
      } as unknown as ServiceDeps;
      const runtime = createOpsRuntime(deps);
      const context = { conversationId: 'conv-config' };

      const petArgs = {
        petClickThrough: true,
        petPresenceEnabled: true,
        petPresenceSensitivity: 'high',
        petRoamingEnabled: true,
        petRoamingPausePolicy: 'standard',
        proactiveEnabled: true,
        doNotDisturbEnabled: true,
        doNotDisturbStartHour: 22,
        interactionLinesEnabled: false,
      };
      const petPreview = await runtime.preview({ commandId: 'config.set-pet', args: petArgs }, context);
      expect(petPreview.ok).toBe(true);
      expect((petPreview.data as PreviewData).changes).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ field: 'petClickThrough', after: true }),
          expect.objectContaining({ field: 'petRoamingPausePolicy', after: 'standard' }),
          expect.objectContaining({ field: 'doNotDisturbStartHour', after: 22 }),
        ]),
      );
      const petExecuted = await runtime.executeWrite(
        { commandId: 'config.set-pet', args: petArgs, confirmToken: (petPreview.data as PreviewData).confirm!.token },
        context,
      );
      expect(petExecuted.ok).toBe(true);
      const voice = readVoiceSettings(createSettingsRepository(ctx.db));
      expect(voice).toMatchObject({
        petClickThrough: true,
        petPresenceEnabled: true,
        petPresenceSensitivity: 'high',
        petRoamingEnabled: true,
        petRoamingPausePolicy: 'standard',
        proactiveEnabled: true,
      });
      expect(createSettingsService(deps).get()).toMatchObject({
        doNotDisturbEnabled: true,
        doNotDisturbStartHour: 22,
        interactionLinesEnabled: false,
      });
      const badPet = await runtime.preview(
        { commandId: 'config.set-pet', args: { petPresenceSensitivity: 'ultra' } },
        context,
      );
      expect(badPet.ok).toBe(false);
      expect(String(badPet.reason)).toContain('invalid_args');

      const soundArgs = { workSoundDone: false, eventFrequencyTier: 'high' };
      const soundPreview = await runtime.preview({ commandId: 'config.set-sound', args: soundArgs }, context);
      expect(soundPreview.ok).toBe(true);
      const soundExecuted = await runtime.executeWrite(
        { commandId: 'config.set-sound', args: soundArgs, confirmToken: (soundPreview.data as PreviewData).confirm!.token },
        context,
      );
      expect(soundExecuted.ok).toBe(true);
      expect(createSettingsService(deps).get()).toMatchObject({ workSoundDone: false, eventFrequencyTier: 'high' });

      const memoryArgs = {
        memoryWorkspaceEnabled: true,
        memoryEventRetentionDays: 30,
        memoryWorkspaceDailyTokenBudget: 5000,
      };
      const memoryPreview = await runtime.preview({ commandId: 'config.set-memory', args: memoryArgs }, context);
      expect(memoryPreview.ok).toBe(true);
      const memoryExecuted = await runtime.executeWrite(
        { commandId: 'config.set-memory', args: memoryArgs, confirmToken: (memoryPreview.data as PreviewData).confirm!.token },
        context,
      );
      expect(memoryExecuted.ok).toBe(true);
      expect(createSettingsService(deps).get()).toMatchObject({
        memoryWorkspaceEnabled: true,
        memoryEventRetentionDays: 30,
        memoryWorkspaceDailyTokenBudget: 5000,
      });
      const badMemory = await runtime.preview(
        { commandId: 'config.set-memory', args: { memoryEventRetentionDays: 45 } },
        context,
      );
      expect(badMemory.ok).toBe(false);

      const mcpTools = await runtime.execute('mcp.tools', { server: '文件服务器' }, context);
      expect(mcpTools.ok).toBe(true);
      expect((mcpTools.data as { items: Array<{ qualifiedName: string }> }).items).toEqual([
        expect.objectContaining({ qualifiedName: 'mcp:文件服务器:list_files', permission: 'write' }),
      ]);
      const missingMcp = await runtime.execute('mcp.tools', { server: '不存在' }, context);
      expect(missingMcp.reason).toBe('mcp_server_not_found');

      const described = await runtime.execute('skill.describe', { skill: '会议技能' }, context);
      expect(described.ok).toBe(true);
      const skillData = described.data as { name: string; promptTemplateCount: number; description: string };
      expect(skillData).toMatchObject({ name: '会议技能', promptTemplateCount: 1, description: '整理会议纪要' });
      expect(JSON.stringify(described.data)).not.toContain('秘密提示词');
      const missingSkill = await runtime.execute('skill.describe', { skill: '幽灵技能' }, context);
      expect(missingSkill.reason).toBe('skill_not_found');

      const runs = await runtime.execute('flowrun.list', {}, context);
      expect(runs.ok).toBe(true);
      expect(runs.data).toMatchObject({ items: [], total: 0 });
    } finally {
      ctx.db.close();
    }
  });
});
