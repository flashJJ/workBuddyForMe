import { describe, expect, it, vi } from 'vitest';
import type { PetChannelClient } from '@wbfm/core/pet';
import { getPetCapabilityManifest } from './manifest';
import { getCurrentPetCapabilityManifest } from './server-manifest';

const motion = {
  id: 'db-1', canonicalId: 'vrma:story', fileRef: 'story.vrma', byteLength: 1,
  checksum: 'a'.repeat(64), sourceKind: 'vrma', usage: 'gesture', distribution: 'user-import',
  license: { id: 'CC0', commercial: 'yes', modification: 'yes', redistribution: 'yes' },
  rigCompatibility: { vrm0: 'unknown', vrm1: 'dynamic-passed', live2d: 'unknown' },
  loopQuality: 'not-applicable', access: ['story'], reviewStatus: 'dynamic-passed',
  sourceUrl: 'https://example.test/story.vrma',
};

function client(status: PetChannelClient['status']): PetChannelClient {
  return { status } as PetChannelClient;
}

describe('getCurrentPetCapabilityManifest', () => {
  it('status.rig=vrm1 时合并真实目录动作', async () => {
    const manifest = await getCurrentPetCapabilityManifest({
      motions: { list: () => [motion] },
      client: client(async () => ({
        open: true, modelId: 'vrm:current', presenceEnabled: false,
        presencePaused: false, rig: 'vrm1',
      })),
    });
    expect(manifest.rig).toBe('vrm1');
    expect(manifest.motions.find((item) => item.id === 'vrma:story')?.source).toBe('catalog');
  });

  it('桌宠关闭或 rig=null 时返回 unknown 动态清单，不猜 vrm1', async () => {
    const manifest = await getCurrentPetCapabilityManifest({
      motions: { list: () => [motion] },
      client: client(async () => ({
        open: false, modelId: 'haru', presenceEnabled: false,
        presencePaused: false, rig: null,
      })),
    });
    expect(manifest.rig).toBeNull();
    expect(manifest.motions.some((item) => item.source === 'catalog')).toBe(false);
  });

  it('复用长超时 client 时仍向 status 传独立短超时 signal', async () => {
    const status = vi.fn(async (_signal?: AbortSignal) => ({
      open: true, modelId: 'haru', presenceEnabled: false,
      presencePaused: false, rig: 'vrm1' as const,
    }));
    await getCurrentPetCapabilityManifest({
      motions: { list: () => [] },
      client: { status } as unknown as PetChannelClient,
    });
    const signal = status.mock.calls[0]?.[0] as AbortSignal;
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(signal.aborted).toBe(false);
  });

  it('状态通道失败时回落静态缓存，不让能力查询失败', async () => {
    const staticManifest = getPetCapabilityManifest();
    const manifest = await getCurrentPetCapabilityManifest({
      motions: { list: () => [motion] },
      client: client(async () => { throw new Error('MCP disabled'); }),
    });
    expect(manifest).toBe(staticManifest);
  });

  it('旧桌面 status 没有 rig 时按 unknown 处理', async () => {
    const manifest = await getCurrentPetCapabilityManifest({
      motions: { list: () => [motion] },
      client: client(async () => ({
        open: true, modelId: 'haru', presenceEnabled: false, presencePaused: false,
      })),
    });
    expect(manifest.rig).toBeNull();
  });

  it('rig=live2d 仅报告声明能力：不列出动作/姿势/道具/场戏与目录 VRMA', async () => {
    const manifest = await getCurrentPetCapabilityManifest({
      motions: { list: () => [motion] },
      client: client(async () => ({
        open: true, modelId: 'haru', presenceEnabled: false, presencePaused: false, rig: 'live2d',
      })),
    });
    expect(manifest.rig).toBe('live2d');
    expect(manifest.motions).toEqual([]);
    expect(manifest.poses).toEqual([]);
    expect(manifest.props).toEqual([]);
    expect(manifest.scenes).toEqual([]);
    expect(manifest.expressions.length).toBeGreaterThan(0);
    expect(manifest.stage.camera.length).toBeGreaterThan(0);
    expect(manifest.say.expressions.length).toBeGreaterThan(0);
  });
});
