import { afterEach, describe, expect, it } from 'vitest';
import { createAssistantRepository, createEventTriggerRepository, createInstalledEventScriptRepository } from '@wbfm/database';
import { OPS_COMMANDS } from '@wbfm/shared/ops';
import { createOpsRuntime } from '../../../execute';
import { cleanupTempState, seed, type PreviewData } from '../../automation/__tests__/fixtures';

afterEach(cleanupTempState);

describe('v7.63 Ops 自动化治理：触发器 / 事件剧本 / 工作流 / 端点状态', () => {
  it('trigger.list 与 trigger.set-enabled；script.list 与 script.set-enabled', async () => {
    const ctx = seed();
    try {
      const trigger = createEventTriggerRepository(ctx.db).create({
        assistantId: ctx.assistant.id,
        eventId: 'ev.night.snack',
        phrases: ['晚安', '想吃夜宵'],
        cooldownMs: 60000,
        startHour: 0,
        endHour: 23,
        maxPerDay: 3,
        minIntimacy: 0,
        enabled: true,
      });
      createInstalledEventScriptRepository(ctx.db).create({
        id: 'script-1',
        packId: 'pack-1',
        name: '夜间剧本',
        definitionJson: JSON.stringify({ trigger: { phrases: ['困了', '晚安'] } }),
      });
      const runtime = createOpsRuntime(ctx.deps);
      const context = { conversationId: 'conv-control' };

      const triggers = await runtime.execute('trigger.list', { assistantId: ctx.assistant.id }, context);
      expect(triggers.ok).toBe(true);
      expect((triggers.data as { items: Array<{ id: string; phrases: string[] }> }).items).toEqual([
        expect.objectContaining({ id: trigger.id, eventId: 'ev.night.snack', phrases: ['晚安', '想吃夜宵'], enabled: true }),
      ]);

      const disableArgs = { triggerId: trigger.id, enabled: false };
      const triggerPreview = await runtime.preview({ commandId: 'trigger.set-enabled', args: disableArgs }, context);
      expect(triggerPreview.ok).toBe(true);
      expect((triggerPreview.data as PreviewData).changes).toEqual([{ field: 'enabled', before: true, after: false }]);
      const triggerExecuted = await runtime.executeWrite(
        { commandId: 'trigger.set-enabled', args: disableArgs, confirmToken: (triggerPreview.data as PreviewData).confirm!.token },
        context,
      );
      expect(triggerExecuted.ok).toBe(true);
      expect(createEventTriggerRepository(ctx.db).findById(trigger.id)?.enabled).toBe(false);
      const missingTrigger = await runtime.preview(
        { commandId: 'trigger.set-enabled', args: { triggerId: 'ghost', enabled: true } },
        context,
      );
      expect(missingTrigger.ok).toBe(false);
      expect(missingTrigger.reason).toBe('trigger_not_found');

      const scripts = await runtime.execute('script.list', {}, context);
      expect(scripts.ok).toBe(true);
      expect((scripts.data as { items: Array<{ id: string; phrases: string[]; enabled: boolean }> }).items).toEqual([
        expect.objectContaining({ id: 'script-1', name: '夜间剧本', packId: 'pack-1', phrases: ['困了', '晚安'], enabled: true }),
      ]);
      const scriptArgs = { scriptId: 'script-1', enabled: false };
      const scriptPreview = await runtime.preview({ commandId: 'script.set-enabled', args: scriptArgs }, context);
      expect(scriptPreview.ok).toBe(true);
      const scriptExecuted = await runtime.executeWrite(
        { commandId: 'script.set-enabled', args: scriptArgs, confirmToken: (scriptPreview.data as PreviewData).confirm!.token },
        context,
      );
      expect(scriptExecuted.ok).toBe(true);
      expect(createInstalledEventScriptRepository(ctx.db).get('script-1')?.enabled).toBe(false);
      const missingScript = await runtime.preview(
        { commandId: 'script.set-enabled', args: { scriptId: 'ghost', enabled: true } },
        context,
      );
      expect(missingScript.ok).toBe(false);
      expect(missingScript.reason).toBe('event_script_not_found');
    } finally {
      ctx.db.close();
    }
  });

  it('flow.describe 缺失工作流返回 workflow_not_found；opsmcp.status 不泄露令牌', async () => {
    const ctx = seed();
    try {
      const runtime = createOpsRuntime(ctx.deps);
      const context = { conversationId: 'conv-flow' };
      const missing = await runtime.execute('flow.describe', { workflowId: 'ghost-workflow' }, context);
      expect(missing.ok).toBe(false);
      expect(missing.reason).toBe('workflow_not_found');

      const status = await runtime.execute('opsmcp.status', {}, context);
      expect(status.ok).toBe(true);
      expect(status.data).toMatchObject({
        endpoint: '/api/ops/mcp',
        protocol: 'jsonrpc-2.0',
        allowedClients: [],
        tokenConfigured: false,
        toolCount: OPS_COMMANDS.length + 2,
      });
      expect(JSON.stringify(status.data)).not.toContain('token"');
    } finally {
      ctx.db.close();
    }
  });
});

describe('v7.63 Ops 复合场景：recipe.assistant-setup / recipe.reminder', () => {
  it('recipe.assistant-setup 自动选择新建或更新并展开步骤', async () => {
    const ctx = seed();
    try {
      const runtime = createOpsRuntime(ctx.deps);
      const context = { conversationId: 'conv-recipe' };
      const createArgs = { name: '复合助手', temperature: 0.5, memoryEnabled: true };
      const createPreview = await runtime.preview({ commandId: 'recipe.assistant-setup', args: createArgs }, context);
      expect(createPreview.ok).toBe(true);
      expect(createPreview.data).toMatchObject({
        recipe: 'assistant.setup',
        steps: [expect.objectContaining({ commandId: 'assistant.create' })],
      });
      const created = await runtime.executeWrite(
        { commandId: 'recipe.assistant-setup', args: createArgs, confirmToken: (createPreview.data as PreviewData).confirm!.token },
        context,
      );
      expect(created.ok).toBe(true);
      const createdId = (created.data as { assistant: { id: string; temperature: number } }).assistant;
      expect(createdId.temperature).toBe(0.5);

      const updateArgs = { assistantId: createdId.id, temperature: 0.2, maxTokens: 512 };
      const updatePreview = await runtime.preview({ commandId: 'recipe.assistant-setup', args: updateArgs }, context);
      expect(updatePreview.ok).toBe(true);
      expect(updatePreview.data).toMatchObject({
        recipe: 'assistant.setup',
        steps: [expect.objectContaining({ commandId: 'assistant.update' })],
      });
      const updated = await runtime.executeWrite(
        { commandId: 'recipe.assistant-setup', args: updateArgs, confirmToken: (updatePreview.data as PreviewData).confirm!.token },
        context,
      );
      expect(updated.ok).toBe(true);
      expect(createAssistantRepository(ctx.db).findById(createdId.id)).toMatchObject({ temperature: 0.2, maxTokens: 512 });

      const missingName = await runtime.preview({ commandId: 'recipe.assistant-setup', args: {} }, context);
      expect(missingName.ok).toBe(false);
      expect(String(missingName.reason)).toContain('validation_error');
    } finally {
      ctx.db.close();
    }
  });

  it('recipe.reminder 展开为 schedule.create 并校验过期/缺失星期', async () => {
    const ctx = seed();
    try {
      const runtime = createOpsRuntime(ctx.deps);
      const context = { conversationId: 'conv-recipe-reminder' };
      const args = { assistantId: ctx.assistant.id, kind: 'daily', hour: 8, minute: 0, text: '晨间提醒' };
      const preview = await runtime.preview({ commandId: 'recipe.reminder', args }, context);
      expect(preview.ok).toBe(true);
      expect(preview.data).toMatchObject({
        recipe: 'reminder',
        steps: [expect.objectContaining({ commandId: 'schedule.create' })],
      });
      const executed = await runtime.executeWrite(
        { commandId: 'recipe.reminder', args, confirmToken: (preview.data as PreviewData).confirm!.token },
        context,
      );
      expect(executed.ok).toBe(true);
      expect(executed.data).toMatchObject({ schedule: expect.objectContaining({ text: '晨间提醒' }) });

      const badWeekly = await runtime.preview({ commandId: 'recipe.reminder', args: { ...args, kind: 'weekly' } }, context);
      expect(badWeekly.ok).toBe(false);
      expect(String(badWeekly.reason)).toContain('validation_error');
    } finally {
      ctx.db.close();
    }
  });
});
