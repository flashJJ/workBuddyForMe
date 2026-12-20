import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';
import type { ChairSeatRig, SeatVec3 } from '../../../animation/seating';

export interface SeatBoneMetrics {
  hips: SeatVec3;
  knees: { left: SeatVec3; right: SeatVec3 };
  ankles: { left: SeatVec3; right: SeatVec3 };
  toes: { left: SeatVec3 | null; right: SeatVec3 | null };
  /** 场景局部髋部坐标；世界 root 位移已由 matrixWorld 逆变换抵消。 */
  unrootedHips: SeatVec3;
  worldHips: SeatVec3;
  worldAnkles: { left: SeatVec3; right: SeatVec3 };
  forwardZ: 1 | -1;
}

const NAMES = {
  hips: 'hips',
  leftKnee: 'leftLowerLeg',
  rightKnee: 'rightLowerLeg',
  leftAnkle: 'leftFoot',
  rightAnkle: 'rightFoot',
  leftToe: 'leftToes',
  rightToe: 'rightToes',
} as const;

function distance(a: SeatVec3, b: SeatVec3): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

/** 只读骨架证据；不写骨骼，供座椅 IK 与真机验收共用同一坐标定义。 */
export class SeatMetricsReader {
  private readonly inverse = new THREE.Matrix4();
  private readonly point = new THREE.Vector3();

  constructor(private readonly vrm: VRM) {}

  read(): SeatBoneMetrics | null {
    const hips = this.node(NAMES.hips);
    const knees = { left: this.node(NAMES.leftKnee), right: this.node(NAMES.rightKnee) };
    const ankles = { left: this.node(NAMES.leftAnkle), right: this.node(NAMES.rightAnkle) };
    if (!hips || !knees.left || !knees.right || !ankles.left || !ankles.right) return null;
    this.vrm.scene.updateMatrixWorld(true);
    this.inverse.copy(this.vrm.scene.matrixWorld).invert();
    const hip = this.local(hips);
    const leftKnee = this.local(knees.left);
    const rightKnee = this.local(knees.right);
    const leftAnkle = this.local(ankles.left);
    const rightAnkle = this.local(ankles.right);
    const leftToeNode = this.node(NAMES.leftToe);
    const rightToeNode = this.node(NAMES.rightToe);
    const leftToe = leftToeNode ? this.local(leftToeNode) : null;
    const rightToe = rightToeNode ? this.local(rightToeNode) : null;
    const toeDz = [leftToe && leftToe.z - leftAnkle.z, rightToe && rightToe.z - rightAnkle.z]
      .filter((value): value is number => typeof value === 'number')
      .reduce((sum, value, _index, all) => sum + value / all.length, 0);
    const kneeDz = (leftKnee.z - hip.z + rightKnee.z - hip.z) / 2;
    const ankleDz = (leftAnkle.z - hip.z + rightAnkle.z - hip.z) / 2;
    const forwardZ: 1 | -1 = (leftToe || rightToe ? toeDz : kneeDz + ankleDz) >= 0 ? 1 : -1;
    return {
      hips: { ...hip },
      knees: { left: leftKnee, right: rightKnee },
      ankles: { left: leftAnkle, right: rightAnkle },
      toes: { left: leftToe, right: rightToe },
      unrootedHips: { ...hip },
      worldHips: this.world(hips),
      worldAnkles: { left: this.world(ankles.left), right: this.world(ankles.right) },
      forwardZ,
    };
  }

  /** 站立时脚掌相对 scene 的朝向（构造期一次）：坐姿小腿旋转后用它把鞋底还原为站立水平朝向。 */
  captureFootModelQuats(): { left: THREE.Quaternion; right: THREE.Quaternion } | null {
    this.vrm.scene.updateMatrixWorld(true);
    const sceneQ = new THREE.Quaternion();
    this.vrm.scene.getWorldQuaternion(sceneQ);
    sceneQ.invert();
    const read = (name: 'leftFoot' | 'rightFoot'): THREE.Quaternion | null => {
      const node = this.vrm.humanoid?.getNormalizedBoneNode(name as never) ?? this.node(name);
      if (!node) return null;
      node.updateWorldMatrix(true, false);
      const q = new THREE.Quaternion();
      node.getWorldQuaternion(q);
      return q.premultiply(sceneQ);
    };
    const left = read('leftFoot');
    const right = read('rightFoot');
    return left && right ? { left, right } : null;
  }

  /** 绑定姿态下测一次：髋高、踝高、两段腿长（左右平均）。 */
  captureRig(): ChairSeatRig | null {
    const measured = this.read();
    if (!measured) return null;
    const leftHipNode = this.node('leftUpperLeg');
    const rightHipNode = this.node('rightUpperLeg');
    const leftHip = leftHipNode ? this.local(leftHipNode) : measured.unrootedHips;
    const rightHip = rightHipNode ? this.local(rightHipNode) : measured.unrootedHips;
    const leftThigh = distance(leftHip, measured.knees.left);
    const rightThigh = distance(rightHip, measured.knees.right);
    const leftShin = distance(measured.knees.left, measured.ankles.left);
    const rightShin = distance(measured.knees.right, measured.ankles.right);
    const leftLeg = leftThigh + leftShin;
    const rightLeg = rightThigh + rightShin;
    const hipLocalY = measured.unrootedHips.y;
    const hipJointLocalY = (leftHip.y + rightHip.y) / 2;
    const ankleLocalY = (measured.ankles.left.y + measured.ankles.right.y) / 2;
    const legLengthM = (leftLeg + rightLeg) / 2;
    if (!(hipLocalY > 0) || !(hipJointLocalY > 0) || !(legLengthM > 0)) return null;
    return {
      hipLocalY, hipJointLocalY, ankleLocalY, legLengthM, forwardZ: measured.forwardZ,
      thighLengthM: (leftThigh + rightThigh) / 2,
      shinLengthM: (leftShin + rightShin) / 2,
    };
  }

  private node(name: string): THREE.Object3D | null {
    return this.vrm.humanoid?.getRawBoneNode(name as never)
      ?? this.vrm.humanoid?.getNormalizedBoneNode(name as never)
      ?? null;
  }

  private local(node: THREE.Object3D): SeatVec3 {
    return this.world(node, true);
  }

  private world(node: THREE.Object3D, local = false): SeatVec3 {
    node.getWorldPosition(this.point);
    if (local) this.point.applyMatrix4(this.inverse);
    return { x: this.point.x, y: this.point.y, z: this.point.z };
  }
}
