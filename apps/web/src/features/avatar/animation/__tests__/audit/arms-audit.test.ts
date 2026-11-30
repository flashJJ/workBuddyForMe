import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { BoneMask } from '../../contracts';
import { VrmAnimationRuntime } from '../../adapters/vrm';
import { DEFAULT_MOTION_CONTENT } from '../../content';
import { NORM_BONE_NAMES } from '../../mask';
import { MODEL_FILES, loadModelRig, modelPath, type ModelRig } from './vrm-rig';

/**
 * v6.1 T0.1/T0.2：三模型 × 关键动作的手臂审计（真实 VRM 骨长）。
 *
 * 直接跑运行时 `applyMotion`（执行器 → 意图 → 欧拉），读 normalized rig 世界坐标：
 * - 肘屈曲、手相对肩/髋/头的高度、双手间距、头侧水平距离；
 * - 输出 PASS/FAIL 基线表，任一 FAIL 让单测失败。
 *
 * 运行：pnpm --filter @wbfm/web exec vitest run src/features/avatar/animation/__tests__/audit
 */

const ACCENT: BoneMask = {
  include: ['spine', 'head', 'leftArm', 'rightArm', 'leftLeg', 'rightLeg'],
};
const KEEP = [...NORM_BONE_NAMES, 'hips'] as const;

type Side = 'left' | 'right';

interface Metrics {
  wrist: Record<Side, THREE.Vector3>;
  finger: Record<Side, THREE.Vector3>;
  elbow: Record<Side, THREE.Vector3>;
  shoulder: Record<Side, THREE.Vector3>;
  head: THREE.Vector3;
  hips: THREE.Vector3;
  armLen: Record<Side, number>;
  shoulderSpan: number;
  flexion: Record<Side, number>;
}

function deg(rad: number): number {
  return (rad * 180) / Math.PI;
}

function measure(rig: ModelRig): Metrics {
  const world = (name: string): THREE.Vector3 => {
    const node = rig.bones.get(name)?.node;
    if (!node) throw new Error(`缺少骨骼 ${name}`);
    return node.getWorldPosition(new THREE.Vector3());
  };
  const wrist = { left: world('leftHand'), right: world('rightHand') };
  const finger = { left: world('leftIndexDistal'), right: world('rightIndexDistal') };
  const elbow = { left: world('leftLowerArm'), right: world('rightLowerArm') };
  const shoulder = { left: world('leftUpperArm'), right: world('rightUpperArm') };
  const head = world('head');
  const hips = world('hips');
  const rest = rig.rest;
  const armLen = {
    left: rest.get('leftUpperArm')!.distanceTo(rest.get('leftHand')!),
    right: rest.get('rightUpperArm')!.distanceTo(rest.get('rightHand')!),
  };
  const shoulderSpan = rest.get('leftUpperArm')!.distanceTo(rest.get('rightUpperArm')!);
  const flexion = { left: 0, right: 0 };
  for (const side of ['left', 'right'] as const) {
    const a = shoulder[side].clone().sub(elbow[side]);
    const b = wrist[side].clone().sub(elbow[side]);
    const interior = deg(a.angleTo(b));
    flexion[side] = 180 - interior;
  }
  return { wrist, finger, elbow, shoulder, head, hips, armLen, shoulderSpan, flexion };
}

/** 相对该侧臂长归一化后的高度差（正 = 高于参照） */
function above(m: Metrics, side: Side, point: THREE.Vector3): number {
  return (m.wrist[side].y - point.y) / m.armLen[side];
}

type Check = { id: string; ok: (m: Metrics) => boolean; hint: string };

const inBand: (side: Side) => Check = (side) => ({
  id: `${side}.waist-band`,
  ok: (m) => above(m, side, m.hips) > -0.05 && above(m, side, m.shoulder[side]) < -0.05,
  hint: '手应在髋与肩之间',
});
const belowHips = (side: Side, margin = 0.02): Check => ({
  id: `${side}.below-hips`,
  ok: (m) => above(m, side, m.hips) <= margin,
  hint: '手应落在髋部或以下（整理衣角/垂臂）',
});
const belowShoulder = (side: Side, by = 0.1): Check => ({
  id: `${side}.below-shoulder`,
  ok: (m) => above(m, side, m.shoulder[side]) <= -by,
  hint: '手应低于肩',
});
const aboveShoulder = (side: Side, by = 0.2): Check => ({
  id: `${side}.above-shoulder`,
  ok: (m) => above(m, side, m.shoulder[side]) >= by,
  hint: '手应抬到肩以上',
});
const aboveHead = (side: Side): Check => ({
  id: `${side}.above-head`,
  ok: (m) => m.wrist[side].y >= m.head.y,
  hint: '手应举过头骨',
});
/** 指尖到头骨的 3D 距离：比腕点更接近「手是否真的到脸」 */
const fingerNearHead = (side: Side, ratio = 0.5): Check => ({
  id: `${side}.finger-head`,
  ok: (m) => m.finger[side].distanceTo(m.head) <= ratio * m.armLen[side],
  hint: '指尖应落在头骨附近（托腮/掩口/敬礼）',
});
const flexion = (side: Side, min: number, max: number): Check => ({
  id: `${side}.flexion`,
  ok: (m) => m.flexion[side] >= min && m.flexion[side] <= max,
  hint: `肘屈曲应在 ${min}–${max}°`,
});
const raisedForearm = (side: Side): Check => ({
  id: `${side}.forearm-up`,
  ok: (m) => m.wrist[side].y > m.elbow[side].y + 0.1 * m.armLen[side],
  hint: '前臂应向上折起（看表）',
});
const handGap = (max: number, min = 0): Check => ({
  id: 'hands.gap',
  ok: (m) => {
    const gap = Math.abs(m.wrist.left.x - m.wrist.right.x) / m.shoulderSpan;
    return gap >= min && gap <= max;
  },
  hint: `双手间距应在 ${min}–${max} 肩宽之间`,
});

interface AuditCase {
  name: string;
  motion: string;
  ms: number;
  pose: string;
  checks: Check[];
}

const CASES: AuditCase[] = [
  { name: '整理衣角', motion: 'motion.tidy-hem', ms: 1000, pose: 'pose.tidy-hem', checks: [belowHips('left'), belowHips('right'), flexion('left', 5, 145), flexion('right', 5, 145)] },
  { name: '摊手', motion: 'motion.palm-up', ms: 1000, pose: 'pose.palm-up', checks: [inBand('left'), inBand('right'), flexion('left', 5, 145), flexion('right', 5, 145)] },
  { name: '鼓掌合掌', motion: 'motion.clap', ms: 300, pose: 'pose.clap', checks: [belowShoulder('left', 0.15), belowShoulder('right', 0.15), handGap(0.55)] },
  { name: '鼓掌张开', motion: 'motion.clap', ms: 550, pose: 'pose.clap-open', checks: [belowShoulder('left', 0.15), belowShoulder('right', 0.15), handGap(1.2, 0.3)] },
  { name: '指右前', motion: 'motion.point', ms: 1000, pose: 'pose.point-right', checks: [flexion('right', 5, 60), belowHips('left')] },
  { name: '指左前', motion: 'motion.point-left', ms: 1000, pose: 'pose.point-left', checks: [flexion('left', 5, 60), belowHips('right')] },
  { name: '指正前', motion: 'motion.point-front', ms: 1000, pose: 'pose.point-front', checks: [flexion('right', 5, 60)] },
  { name: '看表', motion: 'motion.watch', ms: 1000, pose: 'pose.watch', checks: [raisedForearm('left'), { id: 'left.below-head', ok: (m) => m.wrist.left.y < m.head.y, hint: '看表手应低于头' }, belowHips('right', 0.05)] },
  { name: '敬礼', motion: 'motion.salute', ms: 1000, pose: 'pose.salute', checks: [fingerNearHead('right', 0.5), flexion('right', 60, 150)] },
  { name: '托腮', motion: 'motion.think', ms: 1200, pose: 'pose.chin-rest', checks: [fingerNearHead('right', 0.5), belowHips('left', 0.05)] },
  { name: '掩口', motion: 'motion.cover-mouth', ms: 1000, pose: 'pose.cover-mouth', checks: [fingerNearHead('right', 0.5), belowHips('left', 0.05)] },
  { name: '伸手邀请', motion: 'motion.offer-hand', ms: 1000, pose: 'pose.offer-hand', checks: [inBand('right'), flexion('right', 5, 60), belowHips('left', 0.05)] },
  { name: '左手挥手-抬', motion: 'motion.wave-left', ms: 350, pose: 'pose.wave-left-raised', checks: [aboveShoulder('left', 0.2), belowHips('right', 0.05)] },
  { name: '左手挥手-外', motion: 'motion.wave-left', ms: 650, pose: 'pose.wave-left-out', checks: [aboveShoulder('left', 0.2), belowHips('right', 0.05)] },
  { name: '左手挥手-内', motion: 'motion.wave-left', ms: 850, pose: 'pose.wave-left-in', checks: [aboveShoulder('left', 0.2), belowHips('right', 0.05)] },
  { name: '伸懒腰', motion: 'motion.stretch-up', ms: 1500, pose: 'pose.stance-stretch-up', checks: [aboveHead('left'), aboveHead('right')] },
  { name: '侧伸展', motion: 'motion.side-stretch', ms: 1200, pose: 'pose.side-stretch', checks: [aboveHead('left'), belowHips('right', 0.05), flexion('left', 0, 45), flexion('right', 0, 45)] },
];

function runCase(rig: ModelRig, testCase: AuditCase): { metrics: Metrics; issues: string[] } {
  const runtime = new VrmAnimationRuntime(rig.bones, DEFAULT_MOTION_CONTENT);
  runtime.captureBase();
  const motion = runtime.motions.get(testCase.motion);
  expect(motion, `${testCase.motion} 未注册`).toBeDefined();
  const pose = runtime.poses.get(testCase.pose);
  expect(pose, `${testCase.pose} 未注册`).toBeDefined();
  runtime.applyMotion(testCase.motion, testCase.ms, 1, 0, ACCENT as never);
  rig.scene.updateMatrixWorld(true);
  const metrics = measure(rig);
  const issues = testCase.checks.filter((check) => !check.ok(metrics)).map((check) => `${check.id}: ${check.hint}`);
  return { metrics, issues };
}

describe('三模型手臂审计（真实骨长）', () => {
  for (const model of MODEL_FILES) {
    it(`${model}：${CASES.length} 个关键动作 PASS`, () => {
      const rows: string[] = [];
      const failures: string[] = [];
      for (const testCase of CASES) {
        const rig = loadModelRig(modelPath(model), KEEP);
        const { metrics, issues } = runCase(rig, testCase);
        const mark = issues.length === 0 ? 'PASS' : 'FAIL';
        const l = metrics.flexion.left.toFixed(0);
        const r = metrics.flexion.right.toFixed(0);
        const relS = `${above(metrics, 'left', metrics.shoulder.left).toFixed(2)}/` +
          `${above(metrics, 'right', metrics.shoulder.right).toFixed(2)}`;
        const relHead = `${((metrics.wrist.left.y - metrics.head.y) / metrics.armLen.left).toFixed(2)}/` +
          `${((metrics.wrist.right.y - metrics.head.y) / metrics.armLen.right).toFixed(2)}`;
        const fingerHead = `${(metrics.finger.left.distanceTo(metrics.head) / metrics.armLen.left).toFixed(2)}/` +
          `${(metrics.finger.right.distanceTo(metrics.head) / metrics.armLen.right).toFixed(2)}`;
        const gap = (Math.abs(metrics.wrist.left.x - metrics.wrist.right.x) / metrics.shoulderSpan).toFixed(2);
        rows.push(
          `[${mark}] ${model.padEnd(10)} ${testCase.name.padEnd(8)} ` +
            `${testCase.pose.padEnd(24)} 肘 ${l}/${r}° 手/肩 ${relS} 手/头 ${relHead} 指/头 ${fingerHead} 手距 ${gap}`,
        );
        if (issues.length > 0) failures.push(`${testCase.name}(${testCase.pose}) → ${issues.join('；')}`);
      }
      console.log(`\n${rows.join('\n')}`);
      expect(failures).toEqual([]);
    });
  }
});
