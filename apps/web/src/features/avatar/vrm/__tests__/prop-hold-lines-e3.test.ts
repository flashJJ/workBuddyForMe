import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';
import { FINGER_SEGMENTS } from '@wbfm/motion/poses';
import { describe, expect, it } from 'vitest';
import type { NormalizedBoneRef } from '../../pose/bones';
import { VrmPoseLayer } from '../vrm-pose-layer';

/** E3：无 refit 时，连续台词行为切换是否会改变持伞手指。 */

const DT = 1 / 60;
const HOLD = 'pose.hold-umbrella';
const LINES = ['behavior.bow', 'behavior.chin-rest', 'behavior.hands-on-hips', 'behavior.yawn', 'behavior.hug'];
const SCRIPT_MOTIONS = ['motion.nod', 'motion.bow', 'motion.hug', 'motion.yawn', 'motion.nod'];

function makeRig() {
  const scene = new THREE.Object3D();
  const bones = new Map<string, NormalizedBoneRef>();
  const nodes = new Map<string, THREE.Object3D>();
  const add = (name: string, parent: string | null, x: number) => {
    const node = new THREE.Object3D();
    node.position.set(x, 0, 0);
    (parent ? nodes.get(parent)! : scene).add(node);
    nodes.set(name, node);
    bones.set(name, { name, node, baseQuat: node.quaternion.clone() });
  };

  add('spine', null, 0);
  add('neck', 'spine', 0);
  add('head', 'neck', 0);
  for (const side of ['left', 'right'] as const) {
    add(`${side}Shoulder`, 'spine', 0);
    add(`${side}UpperArm`, `${side}Shoulder`, 0.12);
    add(`${side}LowerArm`, `${side}UpperArm`, 0.26);
    add(`${side}Hand`, `${side}LowerArm`, 0.25);
  }
  const fingers: string[] = [];
  for (const segments of Object.values(FINGER_SEGMENTS)) {
    for (let i = 0; i < segments.length; i += 1) {
      const name = `right${segments[i]}`;
      const parent = i === 0 ? 'rightHand' : `right${segments[i - 1]}`;
      add(name, parent, 0.02);
      fingers.push(name);
    }
  }

  const layer = new VrmPoseLayer({ scene, lookAt: null } as unknown as VRM, bones);
  layer.captureBase(true);
  return { layer, bones, fingers };
}

function snapshot(bones: Map<string, NormalizedBoneRef>, names: readonly string[]) {
  return new Map(names.map((name) => [name, bones.get(name)!.node.quaternion.clone()]));
}

function maxDelta(before: ReadonlyMap<string, THREE.Quaternion>, bones: Map<string, NormalizedBoneRef>) {
  let max = 0;
  for (const [name, q] of before) max = Math.max(max, q.angleTo(bones.get(name)!.node.quaternion));
  return max;
}

function frame(layer: VrmPoseLayer, t: number): void {
  // 与 VrmController Step 0.7/1/4 同序：记住上一帧、恢复行为骨骼、再合成。
  layer.rememberFrame();
  layer.captureMixerPose();
  layer.applyHeadOverlay(t, false, DT, 0, 'right');
  layer.applyPropHold(HOLD, 'right');
}

describe('E3 line behaviors with umbrella hold and no refit', () => {
  it('five behavior changes leave finger base and grip stable', () => {
    const { layer, bones, fingers } = makeRig();
    layer.applyPropHold(HOLD, 'right');
    const first = snapshot(bones, fingers);
    const rounds: Array<{ line: string; maxStep: number; cumulative: number }> = [];
    let t = 0;

    for (const id of LINES) {
      expect(layer.playBehaviorNow(id)).toBe(true);
      let maxStep = 0;
      for (let i = 0; i < 25; i += 1) {
        const before = snapshot(bones, fingers);
        t += DT;
        frame(layer, t);
        maxStep = Math.max(maxStep, maxDelta(before, bones));
      }
      rounds.push({ line: id, maxStep, cumulative: maxDelta(first, bones) });
    }

    console.info('[E3-behavior]', JSON.stringify(rounds, null, 2));
    for (const round of rounds) {
      expect(round.cumulative).toBeLessThan(1e-6);
      expect(round.maxStep).toBeLessThan(1e-6);
    }
    // 没有任何 refit/capture：base 必须始终等于原始 REST。
    assertBasesAtRest(layer, bones, fingers);
  });

  it('five script motion changes leave finger grip stable', () => {
    const { layer, bones, fingers } = makeRig();
    layer.applyPropHold(HOLD, 'right');
    const first = snapshot(bones, fingers);
    let t = 0;

    for (const id of SCRIPT_MOTIONS) {
      expect(layer.playScriptMotion(id, { loop: false, fadeMs: 120 })).toBe(true);
      for (let i = 0; i < 20; i += 1) {
        t += DT;
        frame(layer, t);
      }
      expect(maxDelta(first, bones)).toBeLessThan(1e-6);
    }
    assertBasesAtRest(layer, bones, fingers);
  });
});

function assertBasesAtRest(
  layer: VrmPoseLayer,
  bones: Map<string, NormalizedBoneRef>,
  names: readonly string[],
): void {
  const skeleton = (layer as unknown as {
    anim: { skeleton: { baseOf(name: string): { x: number; y: number; z: number; w: number } | undefined } };
  }).anim.skeleton;
  for (const name of names) {
    const base = skeleton.baseOf(name)!;
    const q = new THREE.Quaternion(base.x, base.y, base.z, base.w);
    expect(q.angleTo(bones.get(name)!.baseQuat)).toBeLessThan(1e-6);
  }
}
