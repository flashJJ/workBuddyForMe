import { afterEach, describe, expect, it } from 'vitest';
import { getSelfProfile } from '../../../../self/self-profile';
import { createOpsRuntime } from '../../../execute';
import { cleanupTempState, seed, type PreviewData } from '../../automation/__tests__/fixtures';

afterEach(cleanupTempState);

describe('v7.62 Ops 记忆与自我', () => {
  it('memory.stats 只读统计；memory.consolidate 预览→确认→执行返回整理摘要', async () => {
    const ctx = seed();
    try {
      const runtime = createOpsRuntime(ctx.deps);
      const context = { conversationId: 'conv-memory' };
      const stats = await runtime.execute('memory.stats', {}, context);
      expect(stats.ok).toBe(true);
      expect(typeof (stats.data as { stats: unknown }).stats).toBe('object');

      const preview = await runtime.preview({ commandId: 'memory.consolidate', args: { limit: 20 } }, context);
      expect(preview.ok).toBe(true);
      expect((preview.data as PreviewData).effects).toEqual({ limit: 20 });
      const executed = await runtime.executeWrite(
        { commandId: 'memory.consolidate', args: { limit: 20 }, confirmToken: (preview.data as PreviewData).confirm!.token },
        context,
      );
      expect(executed.ok).toBe(true);
      expect(typeof (executed.data as { summary: unknown }).summary).toBe('object');

      const badLimit = await runtime.preview({ commandId: 'memory.consolidate', args: { limit: 0 } }, context);
      expect(badLimit.ok).toBe(false);
      expect(String(badLimit.reason)).toContain('validation_error');
    } finally {
      ctx.db.close();
    }
  });

  it('self.status / self.desires 可读；self.update-profile 预览差异并写入，空显示名被拒', async () => {
    const ctx = seed();
    try {
      const runtime = createOpsRuntime(ctx.deps);
      const context = { conversationId: 'conv-self' };
      const status = await runtime.execute('self.status', {}, context);
      expect(status.ok).toBe(true);
      const statusData = status.data as {
        profile: { displayName: string; status: string };
        counts: { memories: number; desires: number };
      };
      expect(statusData.profile.displayName).toBeTruthy();
      expect(statusData.profile.status).toBeTruthy();
      expect(typeof statusData.counts.memories).toBe('number');

      const desires = await runtime.execute('self.desires', {}, context);
      expect(desires.ok).toBe(true);
      expect(desires.data).toMatchObject({ items: [], total: 0 });
      const badStatus = await runtime.execute('self.desires', { status: 'sleeping' }, context);
      expect(badStatus.ok).toBe(false);
      expect(String(badStatus.reason)).toContain('invalid_args');

      const updateArgs = { displayName: '小星', traits: ['细心', '好奇'], selfReference: '本星' };
      const preview = await runtime.preview({ commandId: 'self.update-profile', args: updateArgs }, context);
      expect(preview.ok).toBe(true);
      expect((preview.data as PreviewData).changes).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ field: 'displayName', after: '小星' }),
          expect.objectContaining({ field: 'selfReference', after: '本星' }),
        ]),
      );
      const executed = await runtime.executeWrite(
        { commandId: 'self.update-profile', args: updateArgs, confirmToken: (preview.data as PreviewData).confirm!.token },
        context,
      );
      expect(executed.ok).toBe(true);
      const profile = getSelfProfile(ctx.deps);
      expect(profile).toMatchObject({ displayName: '小星', selfReference: '本星', traits: ['细心', '好奇'] });

      const clearArgs = { selfReference: '', likes: [] };
      const clearPreview = await runtime.preview({ commandId: 'self.update-profile', args: clearArgs }, context);
      expect(clearPreview.ok).toBe(true);
      expect((clearPreview.data as PreviewData).changes).toEqual(
        expect.arrayContaining([expect.objectContaining({ field: 'selfReference', after: null })]),
      );
      const cleared = await runtime.executeWrite(
        { commandId: 'self.update-profile', args: clearArgs, confirmToken: (clearPreview.data as PreviewData).confirm!.token },
        context,
      );
      expect(cleared.ok).toBe(true);
      expect(getSelfProfile(ctx.deps)?.selfReference).toBeNull();

      const emptyName = await runtime.preview({ commandId: 'self.update-profile', args: { displayName: '   ' } }, context);
      expect(emptyName.ok).toBe(false);
      expect(String(emptyName.reason)).toContain('displayName 不能为空');
      const noFields = await runtime.preview({ commandId: 'self.update-profile', args: {} }, context);
      expect(noFields.ok).toBe(false);
      expect(String(noFields.reason)).toContain('至少提供一个更新字段');
    } finally {
      ctx.db.close();
    }
  });
});
