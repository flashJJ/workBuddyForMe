import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';
import { MotionMixer } from '../../vrm-motion-mixer';
import type { MotionPoolEntry } from '../../../motion/motion-segments';

export function fakeVrm(): VRM {
  const armNode = (name: string) =>
    name === 'leftUpperArm' || name === 'rightUpperArm' ? ({ name } as THREE.Object3D) : null;
  return {
    scene: new THREE.Object3D(),
    humanoid: { getNormalizedBoneNode: armNode },
    update: () => {},
  } as unknown as VRM;
}

export function poolEntry(
  clip: THREE.AnimationClip,
  segment: MotionPoolEntry['segment'],
  entryKey: string | null,
): MotionPoolEntry {
  return { clip, name: clip.name, segment, entryKey, mood: 'normal', minRelationshipLevel: null };
}

export function armClip(name: string, duration: number): THREE.AnimationClip {
  const track = (node: string) =>
    new THREE.QuaternionKeyframeTrack(`${node}.quaternion`, [0, duration], [0, 0, 0, 1, 0, 0, 0, 1]);
  return new THREE.AnimationClip(name, duration, [track('leftUpperArm'), track('rightUpperArm')]);
}

export function activeWeights(mixer: MotionMixer): Record<string, number> {
  const internal = (mixer as unknown as { mixer: THREE.AnimationMixer & { _actions: THREE.AnimationAction[] } }).mixer;
  const out: Record<string, number> = {};
  for (const action of internal._actions) {
    const weight = action.getEffectiveWeight();
    if (weight <= 0.001) continue;
    const name = action.getClip().name;
    out[name] = Math.max(out[name] ?? 0, weight);
  }
  return out;
}
