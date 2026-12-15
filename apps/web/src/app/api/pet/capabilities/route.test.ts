import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from './route';
import { getPetCapabilityManifest } from '@/features/pet/capabilities';

const list = vi.fn(() => [] as unknown[]);
vi.mock('@/lib/server/container', () => ({
  getServices: () => ({ motions: { list } }),
}));

const storyAsset = {
  id: 'db-1',
  canonicalId: 'vrma:story',
  name: 'story',
  fileRef: 'story.vrma',
  byteLength: 1024,
  checksum: 'a'.repeat(64),
  sourceKind: 'vrma',
  usage: 'gesture',
  distribution: 'user-import',
  license: { id: 'CC0', commercial: 'yes', modification: 'yes', redistribution: 'yes' },
  rigCompatibility: { vrm0: 'unknown', vrm1: 'dynamic-passed', live2d: 'unknown' },
  loopQuality: 'not-applicable',
  access: ['story'],
  reviewStatus: 'dynamic-passed',
  sourceUrl: 'https://example.test/story.vrma',
};

describe('GET /api/pet/capabilities', () => {
  beforeEach(() => list.mockReset().mockReturnValue([storyAsset]));

  it('无 rig 保持静态清单；有效 rig 只追加 story 可播放目录动作', async () => {
    const staticBody = await (await GET(new Request('http://x/api/pet/capabilities'))).json();
    expect(staticBody.data.rig).toBeUndefined();
    expect(staticBody.data.digest).toBe(getPetCapabilityManifest().digest);
    expect(staticBody.data.motions.some((motion: { id: string }) => motion.id === 'vrma:story')).toBe(false);

    const response = await GET(new Request('http://x/api/pet/capabilities?rig=vrm1'));
    const body = (await response.json()).data;
    expect(body.rig).toBe('vrm1');
    expect(body.motions.find((motion: { id: string }) => motion.id === 'vrma:story')).toMatchObject({
      source: 'catalog',
    });
  });

  it('unknown/Live2D 不追加；非法 rig 返回 422', async () => {
    const unknown = await GET(new Request('http://x/api/pet/capabilities?rig=unknown'));
    expect((await unknown.json()).data.rig).toBeNull();
    const live2d = await GET(new Request('http://x/api/pet/capabilities?rig=live2d'));
    expect((await live2d.json()).data.motions.some((motion: { source: string }) =>
      motion.source === 'catalog')).toBe(false);
    const invalid = await GET(new Request('http://x/api/pet/capabilities?rig=vrm9'));
    expect(invalid.status).toBe(422);
  });
});
