import { describe, expect, it } from 'vitest';
import { buildPetCapabilityManifest } from '../pet/capabilities/build';
import {
  actorCapabilitiesFromPetManifest,
  declaredChannelsFromPetManifest,
  missingPerformanceChannels,
} from './capabilities';

const base = {
  actorId: 'actor:pet',
  generation: 2,
  stage: { camera: ['close'], lighting: ['warm'], slots: ['center'], defaultMoveDurationMs: 800 },
} as const;

function manifest(overrides: {
  motions?: Array<{ id: string; durationMs: number }>;
  poses?: string[];
  expressions?: Array<'joy'>;
  props?: Array<{ id: string; kind: 'stage'; seat?: boolean }>;
  scenes?: Array<{ id: string; durationMs: number; props: string[] }>;
} = {}) {
  return buildPetCapabilityManifest({
    ...base,
    say: { expressions: ['joy'] },
    motions: overrides.motions ?? [],
    poses: overrides.poses ?? [],
    expressions: overrides.expressions ?? [],
    props: overrides.props ?? [],
    scenes: overrides.scenes ?? [],
  });
}

describe('ActorCapabilities pet manifest projection', () => {
  it('无动作/道具/场景时不猜 body/root/桌面；say 与基础机位灯光按清单声明', () => {
    const caps = actorCapabilitiesFromPetManifest({ actorId: 'a', manifest: manifest(), generation: 1 });
    expect(caps.source).toBe('pet-manifest');
    expect(caps.channels).toEqual(['subtitle', 'camera', 'lighting']);
    expect(caps.channels).not.toContain('root-local');
    expect(caps.channels).not.toContain('window-bounds');
    expect(caps.channels).not.toContain('desktop-observe');
    expect(caps.rig).toBe('unknown');
  });

  it('非空真实列表投影 face/body/prop/scene/camera/lighting，seat 也声明 body', () => {
    const caps = declaredChannelsFromPetManifest(manifest({
      motions: [{ id: 'motion.wave', durationMs: 1000 }],
      expressions: ['joy'],
      props: [{ id: 'chair', kind: 'stage', seat: true }],
      scenes: [{ id: 'scene.tea', durationMs: 2000, props: ['chair'] }],
    }));
    expect(caps).toEqual(['face', 'subtitle', 'body', 'prop', 'scene', 'camera', 'lighting']);
  });

  it('缺失通道按 required 去重保序，支持判断不修改输入', () => {
    const caps = actorCapabilitiesFromPetManifest({ actorId: 'a', manifest: manifest(), generation: 1 });
    expect(missingPerformanceChannels(caps, ['body', 'face', 'body', 'root-local'])).toEqual([
      'body', 'face', 'root-local',
    ]);
    expect(missingPerformanceChannels(caps, [])).toEqual([]);
  });
});
