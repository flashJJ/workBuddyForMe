import { afterEach, describe, expect, it, vi } from 'vitest';
import { setDataRootForTest } from '@wbfm/config';
import { createSettingsRepository } from '@wbfm/database';
import type { ServiceDeps } from '../../../../services/base/deps';
import { createSettingsService } from '../../../../services/settings';
import { readVoiceSettings } from '../../../../voice/voice-settings';
import { createOpsRuntime } from '../../../execute';
import { cleanupTempState, createTempDir, seed, type PreviewData } from '../../automation/__tests__/fixtures';

afterEach(cleanupTempState);

const manifest = {
  version: 1,
  digest: 'abcd1234',
  rig: 'vrm1',
  motions: [{ id: 'motion:wave' }],
  poses: ['stand'],
  expressions: ['joy'],
  props: [{ id: 'book' }],
  scenes: [{ id: 'tea-time' }],
  say: { maxChars: 100, maxDurationMs: 5000, expressions: ['joy'] },
  stage: { camera: ['wide'], lighting: ['warm'], slots: ['left'], defaultMoveDurationMs: 500 },
  limits: { maxSequenceMs: 5000, maxSequenceItems: 4, maxCallsPerTurn: 3 },
};

function withPet() {
  const ctx = seed();
  const dataRoot = createTempDir();
  setDataRootForTest(dataRoot);
  const perform = vi.fn(async () => ({ ok: true }));
  const stop = vi.fn(async () => undefined);
  const deps = {
    ...ctx.deps,
    pet: { capabilities: async () => manifest, perform, stop },
  } as unknown as ServiceDeps;
  return { ...ctx, deps, baseDeps: ctx.deps, perform, stop };
}

describe('v7.62 Ops 桌宠自操控：pet.* / 形象 / 声音卡', () => {
  it('pet.status 与 pet.capabilities 只读汇总；无桌宠桥时返回 pet_bridge_unavailable', async () => {
    const ctx = withPet();
    try {
      const runtime = createOpsRuntime(ctx.deps);
      const context = { conversationId: 'conv-pet-status' };
      const status = await runtime.execute('pet.status', {}, context);
      expect(status.ok).toBe(true);
      const statusData = status.data as {
        pet: { avatarModelId: string; petEnabled: boolean };
        work: { workBubbleMode: string };
        bridgeAvailable: boolean;
      };
      expect(statusData.pet.avatarModelId).toBeTruthy();
      expect(statusData.pet.petEnabled).toBe(false);
      expect(statusData.work.workBubbleMode).toBeTruthy();
      expect(statusData.bridgeAvailable).toBe(true);

      const caps = await runtime.execute('pet.capabilities', {}, context);
      expect(caps.ok).toBe(true);
      expect(caps.data).toMatchObject({
        rig: 'vrm1',
        motions: ['motion:wave'],
        poses: ['stand'],
        expressions: ['joy'],
        props: ['book'],
        scenes: ['tea-time'],
      });

      const noBridge = createOpsRuntime(ctx.baseDeps);
      const unavailable = await noBridge.execute('pet.capabilities', {}, context);
      expect(unavailable.ok).toBe(false);
      expect(unavailable.reason).toBe('pet_bridge_unavailable');
    } finally {
      ctx.db.close();
    }
  });

  it('pet.say / pet.act / pet.stop 预览→确认→执行调用桌宠桥；非法输入被拒绝', async () => {
    const ctx = withPet();
    try {
      const runtime = createOpsRuntime(ctx.deps);
      const context = { conversationId: 'conv-pet-perform' };
      const sayArgs = { text: '你好呀', tts: true, expression: 'joy' };
      const sayPreview = await runtime.preview({ commandId: 'pet.say', args: sayArgs }, context);
      expect(sayPreview.ok).toBe(true);
      expect(String((sayPreview.data as { summary?: string }).summary)).toContain('你好呀');
      const said = await runtime.executeWrite(
        { commandId: 'pet.say', args: sayArgs, confirmToken: (sayPreview.data as PreviewData).confirm!.token },
        context,
      );
      expect(said.ok).toBe(true);
      expect(ctx.perform).toHaveBeenCalledWith({ kind: 'say', text: '你好呀', tts: true, expression: 'joy' });

      const emptySay = await runtime.preview({ commandId: 'pet.say', args: { text: '' } }, context);
      expect(emptySay.ok).toBe(false);
      expect(String(emptySay.reason)).toContain('validation_error');

      const actArgs = { motionId: 'motion:wave' };
      const actPreview = await runtime.preview({ commandId: 'pet.act', args: actArgs }, context);
      expect(actPreview.ok).toBe(true);
      const acted = await runtime.executeWrite(
        { commandId: 'pet.act', args: actArgs, confirmToken: (actPreview.data as PreviewData).confirm!.token },
        context,
      );
      expect(acted.ok).toBe(true);
      expect(ctx.perform).toHaveBeenCalledWith({ kind: 'motion', id: 'motion:wave' });

      const ambiguous = await runtime.preview(
        { commandId: 'pet.act', args: { motionId: 'motion:wave', poseId: 'stand' } },
        context,
      );
      expect(ambiguous.ok).toBe(false);
      expect(String(ambiguous.reason)).toContain('只能提供一个');
      const missingAct = await runtime.preview({ commandId: 'pet.act', args: {} }, context);
      expect(missingAct.ok).toBe(false);

      const stopPreview = await runtime.preview({ commandId: 'pet.stop', args: {} }, context);
      expect(stopPreview.ok).toBe(true);
      const stopped = await runtime.executeWrite(
        { commandId: 'pet.stop', args: {}, confirmToken: (stopPreview.data as PreviewData).confirm!.token },
        context,
      );
      expect(stopped.ok).toBe(true);
      expect(ctx.stop).toHaveBeenCalledTimes(1);
    } finally {
      ctx.db.close();
    }
  });

  it('无桌宠桥时 pet.say 预览可生成但执行返回 pet_bridge_unavailable；pet.comfort 写语音设置', async () => {
    const ctx = seed();
    try {
      const runtime = createOpsRuntime(ctx.deps);
      const context = { conversationId: 'conv-pet-comfort' };
      const sayPreview = await runtime.preview({ commandId: 'pet.say', args: { text: '离线状态' } }, context);
      expect(sayPreview.ok).toBe(true);
      expect((sayPreview.data as PreviewData).effects).toMatchObject({ bridgeAvailable: false });
      const sayExecuted = await runtime.executeWrite(
        { commandId: 'pet.say', args: { text: '离线状态' }, confirmToken: (sayPreview.data as PreviewData).confirm!.token },
        context,
      );
      expect(sayExecuted.ok).toBe(false);
      expect(sayExecuted.reason).toBe('pet_bridge_unavailable');

      const comfortArgs = { petScale: 1.2, petQuietMode: true };
      const comfortPreview = await runtime.preview({ commandId: 'pet.comfort', args: comfortArgs }, context);
      expect(comfortPreview.ok).toBe(true);
      expect((comfortPreview.data as PreviewData).changes).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ field: 'petScale', after: 1.2 }),
          expect.objectContaining({ field: 'petQuietMode', after: true }),
        ]),
      );
      const comfortExecuted = await runtime.executeWrite(
        { commandId: 'pet.comfort', args: comfortArgs, confirmToken: (comfortPreview.data as PreviewData).confirm!.token },
        context,
      );
      expect(comfortExecuted.ok).toBe(true);
      const voice = readVoiceSettings(createSettingsRepository(ctx.db));
      expect(voice.petScale).toBe(1.2);
      expect(voice.petQuietMode).toBe(true);

      const badComfort = await runtime.preview({ commandId: 'pet.comfort', args: { petScale: 9 } }, context);
      expect(badComfort.ok).toBe(false);
      expect(String(badComfort.reason)).toContain('validation_error');
    } finally {
      ctx.db.close();
    }
  });

  it('vrm.list / vrm.activate（仅允许内置或已导入形象）与 voice.profiles', async () => {
    const ctx = withPet();
    try {
      const runtime = createOpsRuntime(ctx.deps);
      const context = { conversationId: 'conv-vrm' };
      const listed = await runtime.execute('vrm.list', {}, context);
      expect(listed.ok).toBe(true);
      expect(listed.data).toMatchObject({ items: [], total: 0 });

      const activateArgs = { avatarModelId: 'haru' };
      const preview = await runtime.preview({ commandId: 'vrm.activate', args: activateArgs }, context);
      expect(preview.ok).toBe(true);
      expect((preview.data as PreviewData).changes).toEqual([
        expect.objectContaining({ field: 'avatarModelId', after: 'haru' }),
      ]);
      const executed = await runtime.executeWrite(
        { commandId: 'vrm.activate', args: activateArgs, confirmToken: (preview.data as PreviewData).confirm!.token },
        context,
      );
      expect(executed.ok).toBe(true);
      expect(readVoiceSettings(createSettingsRepository(ctx.db)).avatarModelId).toBe('haru');

      const ghost = await runtime.preview({ commandId: 'vrm.activate', args: { avatarModelId: 'ghost' } }, context);
      expect(ghost.ok).toBe(false);
      expect(String(ghost.reason)).toContain('validation_error');

      const profiles = await runtime.execute('voice.profiles', {}, context);
      expect(profiles.ok).toBe(true);
      const profilesData = profiles.data as { presets: unknown[]; profiles: Record<string, unknown> };
      expect(profilesData.presets.length).toBeGreaterThan(0);
      expect(profilesData.profiles).toEqual({});
    } finally {
      ctx.db.close();
    }
  });
});

describe('v7.62 Ops 舞台与背景', () => {
  it('stage.scenes / background.list / background.set / stage.set-preferences 契约', async () => {
    const ctx = withPet();
    try {
      const runtime = createOpsRuntime(ctx.deps);
      const context = { conversationId: 'conv-stage' };
      const scenes = await runtime.execute('stage.scenes', {}, context);
      expect(scenes.ok).toBe(true);
      expect(scenes.data).toMatchObject({ items: [], total: 0 });

      const before = await runtime.execute('background.list', {}, context);
      expect(before.ok).toBe(true);
      expect((before.data as { builtinIds: string[] }).builtinIds).toContain('none');

      const bgArgs = {
        scope: 'pet',
        sourceKind: 'builtin',
        sourceId: 'wallpaper.dusk',
        fit: 'contain',
        dim: 0.3,
      };
      const bgPreview = await runtime.preview({ commandId: 'background.set', args: bgArgs }, context);
      expect(bgPreview.ok).toBe(true);
      expect((bgPreview.data as PreviewData).changes).toEqual(
        expect.arrayContaining([expect.objectContaining({ field: 'background.pet.source' })]),
      );
      const bgExecuted = await runtime.executeWrite(
        { commandId: 'background.set', args: bgArgs, confirmToken: (bgPreview.data as PreviewData).confirm!.token },
        context,
      );
      expect(bgExecuted.ok).toBe(true);
      const stored = (createSettingsService(ctx.deps).get() as unknown as {
        background?: { pet?: { fit?: string; source?: { id?: string } } };
      }).background;
      expect(stored?.pet).toMatchObject({ fit: 'contain', source: { kind: 'builtin', id: 'wallpaper.dusk' } });

      const badMode = await runtime.preview(
        { commandId: 'background.set', args: { ...bgArgs, scope: 'stage', mode: 'chat' } },
        context,
      );
      expect(badMode.ok).toBe(false);
      expect(String(badMode.reason)).toContain('仅 main 作用域支持 mode');
      const badSource = await runtime.preview(
        { commandId: 'background.set', args: { ...bgArgs, sourceKind: 'remote' } },
        context,
      );
      expect(badSource.ok).toBe(false);

      const prefArgs = { camera: 'close', outfit: 'xuetuan-night' };
      const prefPreview = await runtime.preview({ commandId: 'stage.set-preferences', args: prefArgs }, context);
      expect(prefPreview.ok).toBe(true);
      expect((prefPreview.data as PreviewData).changes).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ field: 'camera', after: 'close' }),
          expect.objectContaining({ field: 'outfit', after: 'xuetuan-night' }),
        ]),
      );
      const prefExecuted = await runtime.executeWrite(
        { commandId: 'stage.set-preferences', args: prefArgs, confirmToken: (prefPreview.data as PreviewData).confirm!.token },
        context,
      );
      expect(prefExecuted.ok).toBe(true);
      const prefs = (createSettingsService(ctx.deps).get() as unknown as {
        stagePreferences?: { camera?: string | null; outfit?: string };
      }).stagePreferences;
      expect(prefs).toMatchObject({ camera: 'close', outfit: 'xuetuan-night' });

      const clearCamera = await runtime.preview(
        { commandId: 'stage.set-preferences', args: { camera: '' } },
        context,
      );
      expect(clearCamera.ok).toBe(true);
      expect((clearCamera.data as PreviewData).changes).toEqual([
        expect.objectContaining({ field: 'camera', before: 'close', after: null }),
      ]);
      const badOutfit = await runtime.preview(
        { commandId: 'stage.set-preferences', args: { outfit: 'ghost-outfit' } },
        context,
      );
      expect(badOutfit.ok).toBe(false);
      expect(String(badOutfit.reason)).toContain('invalid_args');
    } finally {
      ctx.db.close();
    }
  });
});
