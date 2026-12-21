import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { BoneMask } from '../../contracts';
import type { NormalizedBoneRef } from '../../../pose/bones';
import { VrmAnimationRuntime } from '../../adapters/vrm';
import { POSE_ARM_INTENTS } from '@wbfm/motion/poses';
import { applyMotionArmIntent } from '../../arms/motion-intent';
import { validateArmIntent, validateArmIntents } from '../../arms/validate';
import { PoseLibrary } from '../../pose';
import { NORM_BONE_NAMES } from '../../mask';

const ACCENT: BoneMask = {
  include: ['spine', 'head', 'leftArm', 'rightArm', 'leftLeg', 'rightLeg'],
};
const ARM_BONES = new Set([
  'leftUpperArm', 'leftLowerArm', 'leftHand',
  'rightUpperArm', 'rightLowerArm', 'rightHand',
]);

function ref(name: string, node: THREE.Object3D): NormalizedBoneRef {
  return { name, node, baseQuat: node.quaternion.clone() };
}

function makeRig() {
  const scene = new THREE.Object3D();
  const bones = new Map<string, NormalizedBoneRef>();
  for (const name of NORM_BONE_NAMES) {
    if (ARM_BONES.has(name)) continue;
    const node = new THREE.Object3D();
    scene.add(node);
    bones.set(name, ref(name, node));
  }
  for (const side of ['left', 'right'] as const) {
    const sign = side === 'left' ? 1 : -1;
    const upper = new THREE.Object3D();
    upper.position.set(sign * 0.2, 1.4, 0);
    scene.add(upper);
    const lower = new THREE.Object3D();
    lower.position.set(0, -0.3, 0);
    upper.add(lower);
    const hand = new THREE.Object3D();
    hand.position.set(0, -0.3, 0);
    lower.add(hand);
    bones.set(`${side}UpperArm`, ref(`${side}UpperArm`, upper));
    bones.set(`${side}LowerArm`, ref(`${side}LowerArm`, lower));
    bones.set(`${side}Hand`, ref(`${side}Hand`, hand));
  }
  scene.updateMatrixWorld(true);
  return { scene, bones };
}

function worldDir(bones: Map<string, NormalizedBoneRef>, from: string, to: string): THREE.Vector3 {
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  bones.get(from)!.node.getWorldPosition(a);
  bones.get(to)!.node.getWorldPosition(b);
  return b.sub(a).normalize();
}

function expectMotionArms(motionId: string, ms: number, poseId: string, tolerance = 0.01): void {
  const { scene, bones } = makeRig();
  const runtime = new VrmAnimationRuntime(bones);
  runtime.captureBase();
  runtime.applyMotion(motionId, ms, 1, 0, ACCENT);
  scene.updateMatrixWorld(true);
  const intent = POSE_ARM_INTENTS[poseId];
  expect(intent).toBeDefined();
  if (!intent) return;
  for (const side of ['left', 'right'] as const) {
    const upper = new THREE.Vector3(...intent[side].upper);
    const lower = new THREE.Vector3(...intent[side].lower);
    const upperDir = worldDir(bones, `${side}UpperArm`, `${side}LowerArm`);
    const lowerDir = worldDir(bones, `${side}LowerArm`, `${side}Hand`);
    expect(upperDir.angleTo(upper)).toBeLessThan(tolerance);
    expect(lowerDir.angleTo(lower)).toBeLessThan(tolerance);
  }
}

describe('动作采样接管手臂意图', () => {
  it('双手身前：关键帧稳定在意图方向', () => {
    expectMotionArms('motion.hands-front', 1200, 'pose.stance-hands-front');
  });

  it('双手插兜：关键帧稳定在意图方向', () => {
    expectMotionArms('motion.hands-pocket', 1500, 'pose.stance-hands-pocket');
  });

  it('抱臂：关键帧稳定在意图方向', () => {
    expectMotionArms('motion.arms-crossed', 1500, 'pose.stance-arms-crossed');
  });

  it('害羞：左手前收、右手横过胸前', () => {
    expectMotionArms('motion.shy', 1000, 'pose.shy');
  });

  it('摊手：双手停在身前、掌心向上', () => {
    expectMotionArms('motion.palm-up', 1000, 'pose.palm-up');
  });

  it('鼓掌：合掌与张开两个关键帧都走意图', () => {
    expectMotionArms('motion.clap', 300, 'pose.clap');
    expectMotionArms('motion.clap', 550, 'pose.clap-open');
  });

  it('整理衣角：双手垂在髋前，不再抬到肩侧', () => {
    expectMotionArms('motion.tidy-hem', 1000, 'pose.tidy-hem');
  });

  it('指向：右 / 左 / 正前三向都走意图', () => {
    expectMotionArms('motion.point', 1000, 'pose.point-right');
    expectMotionArms('motion.point-left', 1000, 'pose.point-left');
    expectMotionArms('motion.point-front', 1000, 'pose.point-front');
  });

  it('看表 / 敬礼 / 掩口 / 邀请：单臂动作稳定在意图方向', () => {
    expectMotionArms('motion.watch', 1000, 'pose.watch');
    expectMotionArms('motion.salute', 1000, 'pose.salute');
    expectMotionArms('motion.cover-mouth', 1000, 'pose.cover-mouth');
    expectMotionArms('motion.offer-hand', 1000, 'pose.offer-hand');
  });

  it('思考：托腮姿势的左右手都受意图接管', () => {
    // 托腮走执行器路径，垂臂一侧带呼吸微摆，容差放宽到 0.08 rad
    expectMotionArms('motion.think', 1200, 'pose.chin-rest', 0.08);
  });

  it('挥手：右手与左手版本的抬臂关键帧都走意图', () => {
    expectMotionArms('motion.wave', 350, 'pose.wave-raised');
    expectMotionArms('motion.wave-left', 350, 'pose.wave-left-raised');
    expectMotionArms('motion.wave-left', 650, 'pose.wave-left-out');
    expectMotionArms('motion.wave-left', 850, 'pose.wave-left-in');
  });

  it('伸懒腰：上举姿势走意图，不再靠欧拉抬臂', () => {
    expectMotionArms('motion.stretch-up', 1500, 'pose.stance-stretch-up');
  });

  it('伸懒腰全段经前平举过渡，双臂不横向张开成 T-pose', () => {
    for (const ms of [0, 120, 250, 350, 520, 700, 850, 2300, 2450, 2550, 2700, 2850, 2950]) {
      const { scene, bones } = makeRig();
      const runtime = new VrmAnimationRuntime(bones);
      runtime.captureBase();
      runtime.applyMotion('motion.stretch-up', ms, 1, 0, ACCENT);
      scene.updateMatrixWorld(true);
      const left = worldDir(bones, 'leftUpperArm', 'leftLowerArm');
      const right = worldDir(bones, 'rightUpperArm', 'rightLowerArm');
      // T-pose 上臂方向 |x|≈1；经前平举过渡后 |x| 保持在 0.6 以内
      expect(Math.abs(left.x), `left@${ms}`).toBeLessThan(0.6);
      expect(Math.abs(right.x), `right@${ms}`).toBeLessThan(0.6);
    }
  });
});

const DEG = Math.PI / 180;

function vec(v: readonly [number, number, number]): THREE.Vector3 {
  return new THREE.Vector3(...v);
}

/** 肘屈曲角：0 = 完全伸直，180 = 完全折叠 */
function elbowFlexion(poseId: string, side: 'left' | 'right'): number {
  const intent = POSE_ARM_INTENTS[poseId]![side];
  return vec(intent.upper).angleTo(vec(intent.lower)) / DEG;
}

describe('表演姿势意图语义（跨模型不依赖欧拉）', () => {
  const SYMMETRIC = ['pose.palm-up', 'pose.clap', 'pose.clap-open', 'pose.tidy-hem'] as const;

  for (const poseId of SYMMETRIC) {
    it(`${poseId}：左右镜像且肘角在生理范围`, () => {
      const intent = POSE_ARM_INTENTS[poseId];
      expect(intent).toBeDefined();
      for (const side of ['left', 'right'] as const) {
        const flexion = elbowFlexion(poseId, side);
        expect(flexion).toBeGreaterThan(5);
        expect(flexion).toBeLessThan(145);
      }
      expect(intent!.right.upper[0]).toBeCloseTo(-intent!.left.upper[0], 5);
      expect(intent!.right.lower[0]).toBeCloseTo(-intent!.left.lower[0], 5);
      expect(intent!.right.palm![0]).toBeCloseTo(-intent!.left.palm![0], 5);
    });
  }

  it('摊手：掌心朝上', () => {
    for (const side of ['left', 'right'] as const) {
      expect(vec(POSE_ARM_INTENTS['pose.palm-up']![side].palm!).y).toBeGreaterThan(0.9);
    }
  });

  it('合掌 / 张开：掌心朝向中线', () => {
    for (const poseId of ['pose.clap', 'pose.clap-open']) {
      expect(vec(POSE_ARM_INTENTS[poseId]!.left.palm!).x).toBeLessThan(-0.5);
      expect(vec(POSE_ARM_INTENTS[poseId]!.right.palm!).x).toBeGreaterThan(0.5);
    }
  });

  it('整理衣角：掌心朝向身体（-Z），小臂不越过髋部', () => {
    for (const side of ['left', 'right'] as const) {
      const intent = POSE_ARM_INTENTS['pose.tidy-hem']![side];
      expect(vec(intent.palm!).z).toBeLessThan(-0.8);
      expect(intent.lower[1]).toBeLessThan(-0.5);
    }
  });

  it('单臂表演姿势：双臂都有意图，肘折叠不超出生理上限', () => {
    for (const poseId of [
      'pose.point-right',
      'pose.point-left',
      'pose.point-front',
      'pose.watch',
      'pose.write',
      'pose.strum',
      'pose.salute',
      'pose.cover-mouth',
      'pose.offer-hand',
      'pose.chin-rest',
      'pose.yawn',
      'pose.eat-hold',
      'pose.eat-bite',
    ]) {
      const intent = POSE_ARM_INTENTS[poseId];
      expect(intent, poseId).toBeDefined();
      for (const side of ['left', 'right'] as const) {
        expect(elbowFlexion(poseId, side), `${poseId}.${side}`).toBeLessThan(150);
        expect(elbowFlexion(poseId, side), `${poseId}.${side}`).toBeGreaterThan(5);
      }
    }
  });

  it('指向与敬礼：掌心朝向与手位语义一致', () => {
    expect(POSE_ARM_INTENTS['pose.point-right']!.right.palm![0]).toBeGreaterThan(0.3);
    expect(POSE_ARM_INTENTS['pose.salute']!.right.lower[1]).toBeGreaterThan(0.5);
    expect(POSE_ARM_INTENTS['pose.cover-mouth']!.right.palm![2]).toBeLessThan(-0.8);
    expect(POSE_ARM_INTENTS['pose.offer-hand']!.right.palm![1]).toBeGreaterThan(0.9);
  });
});

describe('单端意图接管与降级', () => {
  const sample = (from: string, to: string, t: number) => ({ from, to, t, timeMs: 0, done: false });

  it('另一端是手臂中立姿势：回 HANG 接管，不算降级', () => {
    const { bones } = makeRig();
    const poses = new PoseLibrary([
      { id: 'pose.test-neck', mask: { include: ['head'] }, bones: { head: { x: 0.1 } } },
    ]);
    const degraded = applyMotionArmIntent(
      bones,
      0,
      sample('pose.arms-hang', 'pose.test-neck', 1),
      1,
      ACCENT,
      poses,
    );
    expect(degraded).toBeNull();
    const left = worldDir(bones, 'leftUpperArm', 'leftLowerArm');
    expect(left.angleTo(new THREE.Vector3(0.26, -1, 0.04).normalize())).toBeLessThan(0.01);
  });

  it('另一端姿势自己写手臂但缺意图：不强行接管，返回降级 id', () => {
    const { bones } = makeRig();
    const poses = new PoseLibrary([
      {
        id: 'pose.test-arms',
        mask: { include: ['leftArm', 'rightArm'] },
        bones: { leftUpperArm: { z: 0.5 }, rightUpperArm: { z: -0.5 } },
      },
    ]);
    const degraded = applyMotionArmIntent(
      bones,
      0,
      sample('pose.arms-hang', 'pose.test-arms', 0.5),
      1,
      ACCENT,
      poses,
    );
    expect(degraded).toBe('pose.test-arms');
  });
});

describe('手臂意图组合校验', () => {
  it('整张意图表通过肘屈曲与掌心退化校验', () => {
    expect(validateArmIntents(POSE_ARM_INTENTS)).toEqual([]);
  });

  it('反向肘与掌心平行会被拦截', () => {
    const issues = validateArmIntent('pose.test', 'left', {
      upper: [0, -1, 0],
      lower: [0, 1, 0],
      palm: [0, 1, 0],
    });
    expect(issues.map((issue) => issue.kind)).toContain('elbow');
    expect(issues.map((issue) => issue.kind)).toContain('palm');
  });
});
