import { describe, expect, it, vi } from 'vitest';
import { buildPetCapabilityManifest } from '@wbfm/shared/schemas';
import { ToolArgError, type PetToolConfigSnapshot, type ToolContext } from '../types';
import { petComfortTool, petConfigTool } from './config-tools';

const MANIFEST = buildPetCapabilityManifest({
  motions: [],
  poses: [],
  props: [],
  scenes: [],
  stage: { camera: ['wide'], lighting: ['warm'], slots: ['center'], defaultMoveDurationMs: 1_200 },
});

function baseSnapshot(): PetToolConfigSnapshot {
  return {
    petSize: 'md',
    petScale: 1,
    petOpacity: 1,
    petQuietMode: false,
    petClickThrough: false,
    petPresenceEnabled: false,
    petPresenceSensitivity: 'balanced',
    petTypingEnabled: false,
    petScenePropsEnabled: true,
    petPrivacyMode: 'off',
    petRoamingEnabled: true,
    petRoamingPausePolicy: 'conservative',
    proactiveEnabled: false,
    proactiveIdleSeconds: 300,
  };
}

function context(withConfig = true) {
  let snapshot = baseSnapshot();
  const update = vi.fn(async (patch: Partial<PetToolConfigSnapshot>) => {
    snapshot = { ...snapshot, ...patch };
    return snapshot;
  });
  const read = vi.fn(() => snapshot);
  const ctx: ToolContext = {
    knowledgeBaseIds: [],
    retrieve: async () => [],
    pet: {
      capabilities: () => MANIFEST,
      perform: vi.fn(),
      budget: { calls: 0, sequences: 0 },
      ...(withConfig ? { config: { read, update } } : {}),
    },
  };
  return { ctx, read, update };
}

describe('真机修复：桌宠自身配置工具 pet_comfort / pet_config', () => {
  it('pet_comfort 无参读取当前大小；带字段映射 voice 键写入且不占表演配额', async () => {
    const { ctx, update } = context();
    const current = await petComfortTool.run({}, ctx);
    expect(current.ok).toBe(true);
    expect(JSON.parse(current.output)).toMatchObject({
      applied: false,
      settings: { petSize: 'md', petScale: 1, petQuietMode: false },
    });

    const result = await petComfortTool.run({ size: 'sm', scale: 1.2, quiet: true }, ctx);
    expect(result.ok).toBe(true);
    expect(update).toHaveBeenCalledWith({ petSize: 'sm', petScale: 1.2, petQuietMode: true });
    expect(JSON.parse(result.output)).toMatchObject({
      applied: true,
      changed: ['petSize', 'petScale', 'petQuietMode'],
      settings: { petSize: 'sm', petScale: 1.2, petQuietMode: true },
    });
    expect(result.summary).toContain('已调整桌宠大小/舒适度');
    expect(ctx.pet!.budget.calls).toBe(0);
  });

  it('pet_comfort / pet_config 越界或未知字段按共享 schema 拒绝', async () => {
    const { ctx, update } = context();
    await expect(petComfortTool.run({ scale: 2 }, ctx)).rejects.toBeInstanceOf(ToolArgError);
    await expect(petComfortTool.run({ size: 'huge' }, ctx)).rejects.toBeInstanceOf(ToolArgError);
    await expect(petConfigTool.run({ privacyMode: 'secret' }, ctx)).rejects.toBeInstanceOf(ToolArgError);
    await expect(petConfigTool.run({ proactiveIdleSeconds: 5 }, ctx)).rejects.toBeInstanceOf(ToolArgError);
    expect(update).not.toHaveBeenCalled();
  });

  it('pet_config 读取/更新剩余行为配置（字段映射到语音设置白名单）', async () => {
    const { ctx, update } = context();
    const readResult = await petConfigTool.run({}, ctx);
    expect(readResult.ok).toBe(true);
    expect(JSON.parse(readResult.output)).toMatchObject({
      applied: false,
      settings: { petClickThrough: false, proactiveEnabled: false, proactiveIdleSeconds: 300 },
    });
    const updated = await petConfigTool.run(
      { clickThrough: true, presenceSensitivity: 'high', proactiveIdleSeconds: 90 },
      ctx,
    );
    expect(updated.ok).toBe(true);
    expect(update).toHaveBeenCalledWith({
      petClickThrough: true,
      petPresenceSensitivity: 'high',
      proactiveIdleSeconds: 90,
    });
    expect(JSON.parse(updated.output)).toMatchObject({
      applied: true,
      settings: { petClickThrough: true, petPresenceSensitivity: 'high', proactiveIdleSeconds: 90 },
    });
  });

  it('未注入配置桥时明确返回不可用而不抛错', async () => {
    const { ctx } = context(false);
    const result = await petComfortTool.run({ scale: 1.2 }, ctx);
    expect(result.ok).toBe(false);
    expect(result.output).toContain('未注入配置桥');
    const configResult = await petConfigTool.run({ clickThrough: true }, ctx);
    expect(configResult.ok).toBe(false);
  });
});
