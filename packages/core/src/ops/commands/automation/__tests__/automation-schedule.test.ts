import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAssistantRepository } from '@wbfm/database';
import { createSchedulesService } from '../../../../scheduler/schedules-service';
import type { ServiceDeps } from '../../../../services/base/deps';
import { createOpsRuntime } from '../../../execute';
import { cleanupTempState, seed, type PreviewData } from './fixtures';

afterEach(cleanupTempState);

describe('v7.61 Ops 日常代办：提醒日程', () => {
  it('schedule.create/update/set-enabled/remove 全链路预览→确认→执行，并出现在 schedule.list', async () => {
    const ctx = seed();
    try {
      const runtime = createOpsRuntime(ctx.deps);
      const context = { conversationId: 'conv-schedule' };
      const createArgs = {
        assistantId: ctx.assistant.id,
        kind: 'daily',
        hour: 9,
        minute: 30,
        text: '喝水提醒',
      };
      const preview = await runtime.preview({ commandId: 'schedule.create', args: createArgs }, context);
      expect(preview.ok).toBe(true);
      const created = await runtime.executeWrite(
        { commandId: 'schedule.create', args: createArgs, confirmToken: (preview.data as PreviewData).confirm!.token },
        context,
      );
      expect(created.ok).toBe(true);
      const scheduleId = (created.data as { schedule: { id: string } }).schedule.id;
      const list = await runtime.execute('schedule.list', {}, context);
      expect((list.data as { items: Array<{ id: string }> }).items.map((item) => item.id)).toContain(scheduleId);

      const badWeekly = await runtime.preview(
        { commandId: 'schedule.create', args: { ...createArgs, kind: 'weekly' } },
        context,
      );
      expect(badWeekly.ok).toBe(false);
      expect(String(badWeekly.reason)).toContain('validation_error');

      const updateArgs = { scheduleId, text: '喝水与拉伸提醒', minute: 45 };
      const updatePreview = await runtime.preview({ commandId: 'schedule.update', args: updateArgs }, context);
      expect(updatePreview.ok).toBe(true);
      expect((updatePreview.data as PreviewData).changes).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ field: 'text', after: '喝水与拉伸提醒' }),
          expect.objectContaining({ field: 'minute', after: 45 }),
        ]),
      );
      const updated = await runtime.executeWrite(
        { commandId: 'schedule.update', args: updateArgs, confirmToken: (updatePreview.data as PreviewData).confirm!.token },
        context,
      );
      expect(updated.ok).toBe(true);
      expect((updated.data as { schedule: { text: string; minute: number } }).schedule).toMatchObject({
        text: '喝水与拉伸提醒',
        minute: 45,
      });

      const disableArgs = { scheduleId, enabled: false };
      const disablePreview = await runtime.preview({ commandId: 'schedule.set-enabled', args: disableArgs }, context);
      expect((disablePreview.data as PreviewData).changes).toEqual([{ field: 'enabled', before: true, after: false }]);
      const disabled = await runtime.executeWrite(
        { commandId: 'schedule.set-enabled', args: disableArgs, confirmToken: (disablePreview.data as PreviewData).confirm!.token },
        context,
      );
      expect(disabled.ok).toBe(true);
      expect(createSchedulesService(ctx.deps).get(scheduleId).enabled).toBe(false);

      const removePreview = await runtime.preview({ commandId: 'schedule.remove', args: { scheduleId } }, context);
      expect(removePreview.ok).toBe(true);
      const removed = await runtime.executeWrite(
        { commandId: 'schedule.remove', args: { scheduleId }, confirmToken: (removePreview.data as PreviewData).confirm!.token },
        context,
      );
      expect(removed.ok).toBe(true);
      expect(createSchedulesService(ctx.deps).list()).toHaveLength(0);

      const missing = await runtime.preview({ commandId: 'schedule.update', args: { scheduleId: 'ghost', text: 'x' } }, context);
      expect(missing.ok).toBe(false);
      expect(missing.reason).toBe('schedule_not_found');
    } finally {
      ctx.db.close();
    }
  });

  it('task.stop-all 预览活跃数量并逐个急停；无运行器时明确拒绝', async () => {
    const ctx = seed();
    try {
      const stop = vi.fn(() => true);
      const deps = {
        ...ctx.deps,
        taskRunner: {
          activeRunIds: () => ['run-1', 'run-2'],
          stop,
        },
      } as unknown as ServiceDeps;
      const runtime = createOpsRuntime(deps);
      const context = { conversationId: 'conv-stop' };
      const preview = await runtime.preview({ commandId: 'task.stop-all', args: {} }, context);
      expect(preview.ok).toBe(true);
      expect((preview.data as PreviewData).effects).toEqual({ activeRunIds: ['run-1', 'run-2'] });
      const executed = await runtime.executeWrite(
        { commandId: 'task.stop-all', args: {}, confirmToken: (preview.data as PreviewData).confirm!.token },
        context,
      );
      expect(executed.ok).toBe(true);
      expect(executed.data).toMatchObject({ stopped: 2 });
      expect(stop).toHaveBeenCalledWith('run-1');
      expect(stop).toHaveBeenCalledWith('run-2');

      const noRunner = createOpsRuntime(ctx.deps);
      const unavailable = await noRunner.preview({ commandId: 'task.stop-all', args: {} }, context);
      expect(unavailable.ok).toBe(false);
      expect(unavailable.reason).toBe('task_runner_unavailable');
    } finally {
      ctx.db.close();
    }
  });
});

describe('v7.61 Ops 日常代办：助手', () => {
  it('assistant.create/update（扩展字段）/reorder 生效且非法排序被拒', async () => {
    const ctx = seed();
    try {
      const runtime = createOpsRuntime(ctx.deps);
      const context = { conversationId: 'conv-assistant' };
      const createArgs = { name: '会议纪要助手', temperature: 0.4, memoryEnabled: false, knowledgeBaseIds: [ctx.kb.id] };
      const createPreview = await runtime.preview({ commandId: 'assistant.create', args: createArgs }, context);
      expect(createPreview.ok).toBe(true);
      const created = await runtime.executeWrite(
        { commandId: 'assistant.create', args: createArgs, confirmToken: (createPreview.data as PreviewData).confirm!.token },
        context,
      );
      expect(created.ok).toBe(true);
      const createdAssistant = (created.data as {
        assistant: { id: string; temperature: number; memoryEnabled: boolean };
      }).assistant;
      expect(createdAssistant.temperature).toBe(0.4);
      expect(createdAssistant.memoryEnabled).toBe(false);

      const updateArgs = {
        assistantId: createdAssistant.id,
        name: '纪要小助手',
        temperature: 0.7,
        maxTokens: 1024,
        emoji: '',
        expressionEnabled: false,
      };
      const updatePreview = await runtime.preview({ commandId: 'assistant.update', args: updateArgs }, context);
      expect(updatePreview.ok).toBe(true);
      expect((updatePreview.data as PreviewData).changes).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ field: 'name', after: '纪要小助手' }),
          expect.objectContaining({ field: 'maxTokens', after: 1024 }),
          expect.objectContaining({ field: 'expressionEnabled', after: false }),
        ]),
      );
      const updated = await runtime.executeWrite(
        { commandId: 'assistant.update', args: updateArgs, confirmToken: (updatePreview.data as PreviewData).confirm!.token },
        context,
      );
      expect(updated.ok).toBe(true);
      expect(createAssistantRepository(ctx.db).findById(createdAssistant.id)).toMatchObject({
        name: '纪要小助手',
        temperature: 0.7,
        maxTokens: 1024,
        expressionEnabled: false,
      });

      const allIds = createAssistantRepository(ctx.db).list().map((item) => item.id);
      const reordered = [...allIds].reverse();
      const reorderPreview = await runtime.preview(
        { commandId: 'assistant.reorder', args: { orderedIds: reordered } },
        context,
      );
      expect(reorderPreview.ok).toBe(true);
      const reorderExecuted = await runtime.executeWrite(
        { commandId: 'assistant.reorder', args: { orderedIds: reordered }, confirmToken: (reorderPreview.data as PreviewData).confirm!.token },
        context,
      );
      expect(reorderExecuted.ok).toBe(true);
      const afterReorder = createAssistantRepository(ctx.db).list();
      expect(afterReorder[0]!.id).toBe(reordered[0]);
      expect(afterReorder.map((item) => item.sortOrder)).toEqual(reordered.map((_, index) => index));

      const badReorder = await runtime.preview(
        { commandId: 'assistant.reorder', args: { orderedIds: [ctx.assistant.id] } },
        context,
      );
      expect(badReorder.ok).toBe(false);
      expect(String(badReorder.reason)).toContain('validation_error');
    } finally {
      ctx.db.close();
    }
  });
});
